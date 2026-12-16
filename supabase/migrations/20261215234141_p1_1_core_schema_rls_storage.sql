-- P1.1: Core schema, domain CHECK/UNIQUE/FK constraints, indexes,
-- updated_at trigger, strict authenticated-only RLS, and private warped-sheets bucket.

-- 1. Trigger helper (immutable search_path for Supabase security advisor compliance)
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at = pg_catalog.now();
  RETURN NEW;
END;
$$;

-- 2. public.students
CREATE TABLE public.students (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  section text NOT NULL,
  qr_value text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT students_name_not_blank CHECK (char_length(btrim(name)) > 0),
  CONSTRAINT students_section_not_blank CHECK (char_length(btrim(section)) > 0),
  CONSTRAINT students_qr_value_not_blank CHECK (char_length(btrim(qr_value)) > 0),
  CONSTRAINT uq_students_qr_value UNIQUE (qr_value)
);

CREATE INDEX idx_students_section_name
  ON public.students (section, name);

CREATE TRIGGER trg_students_set_updated_at
  BEFORE UPDATE ON public.students
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- 3. public.exams
CREATE TABLE public.exams (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  subject text NOT NULL DEFAULT '',
  layout text NOT NULL DEFAULT 'zg60',
  item_count smallint NOT NULL,
  photos_cleared_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT exams_title_not_blank CHECK (char_length(btrim(title)) > 0),
  CONSTRAINT exams_layout_valid CHECK (layout IN ('zg60')),
  CONSTRAINT exams_item_count_range CHECK (item_count BETWEEN 1 AND 60)
);

CREATE INDEX idx_exams_created_at_desc
  ON public.exams (created_at DESC);

-- 4. public.answer_keys
CREATE TABLE public.answer_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  exam_id uuid NOT NULL,
  "set" text NOT NULL,
  answers text[] NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fk_answer_keys_exam
    FOREIGN KEY (exam_id) REFERENCES public.exams (id) ON DELETE CASCADE,
  CONSTRAINT uq_answer_keys_exam_set UNIQUE (exam_id, "set"),
  CONSTRAINT answer_keys_set_valid CHECK ("set" IN ('A', 'B', 'C', 'D')),
  CONSTRAINT answer_keys_answers_valid CHECK (
    COALESCE(array_ndims(answers), 0) = 1
    AND COALESCE(array_length(answers, 1), 0) BETWEEN 1 AND 60
    AND array_position(answers, NULL) IS NULL
    AND answers <@ ARRAY['A', 'B', 'C', 'D']::text[]
  )
);

CREATE INDEX idx_answer_keys_exam_id
  ON public.answer_keys (exam_id);

CREATE TRIGGER trg_answer_keys_set_updated_at
  BEFORE UPDATE ON public.answer_keys
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- 5. public.submissions
CREATE TABLE public.submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  exam_id uuid NOT NULL,
  student_id uuid NULL,
  "set" text NULL,
  answers text[] NOT NULL,
  per_bubble_confidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  score_raw smallint NOT NULL DEFAULT 0,
  score_pct numeric(5, 2) NOT NULL DEFAULT 0,
  status text NOT NULL,
  flags text[] NOT NULL DEFAULT '{}'::text[],
  warped_image_path text NULL,
  exif_captured_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fk_submissions_exam
    FOREIGN KEY (exam_id) REFERENCES public.exams (id) ON DELETE CASCADE,
  CONSTRAINT fk_submissions_student
    FOREIGN KEY (student_id) REFERENCES public.students (id) ON DELETE RESTRICT,
  CONSTRAINT submissions_set_valid CHECK ("set" IS NULL OR "set" IN ('A', 'B', 'C', 'D')),
  CONSTRAINT submissions_answers_len_60 CHECK (
    COALESCE(array_ndims(answers), 0) = 1
    AND COALESCE(array_length(answers, 1), 0) = 60
    AND array_position(answers, NULL) IS NULL
  ),
  CONSTRAINT submissions_score_raw_range CHECK (score_raw BETWEEN 0 AND 60),
  CONSTRAINT submissions_score_pct_range CHECK (score_pct BETWEEN 0 AND 100),
  CONSTRAINT submissions_status_valid CHECK (status IN ('ok', 'flagged', 'resolved', 'rejected')),
  CONSTRAINT submissions_warped_image_path_not_blank CHECK (
    warped_image_path IS NULL OR char_length(btrim(warped_image_path)) > 0
  )
);

CREATE INDEX idx_submissions_exam_status_created
  ON public.submissions (exam_id, status, created_at DESC);

CREATE INDEX idx_submissions_student_id
  ON public.submissions (student_id);

CREATE INDEX idx_submissions_exam_student
  ON public.submissions (exam_id, student_id);

CREATE INDEX idx_submissions_warped_image_not_null
  ON public.submissions (exam_id)
  WHERE warped_image_path IS NOT NULL;

CREATE TRIGGER trg_submissions_set_updated_at
  BEFORE UPDATE ON public.submissions
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- 6. Table Row-Level Security & Privileges (Single-Teacher Model; Zero anon Access)
ALTER TABLE public.students ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.answer_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.submissions ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
  public.students,
  public.exams,
  public.answer_keys,
  public.submissions
FROM anon;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.students,
  public.exams,
  public.answer_keys,
  public.submissions
TO authenticated;

CREATE POLICY "students_authenticated_select"
  ON public.students FOR SELECT TO authenticated USING (true);
CREATE POLICY "students_authenticated_insert"
  ON public.students FOR INSERT TO authenticated WITH CHECK (true);
CREATE POLICY "students_authenticated_update"
  ON public.students FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "students_authenticated_delete"
  ON public.students FOR DELETE TO authenticated USING (true);

CREATE POLICY "exams_authenticated_select"
  ON public.exams FOR SELECT TO authenticated USING (true);
CREATE POLICY "exams_authenticated_insert"
  ON public.exams FOR INSERT TO authenticated WITH CHECK (true);
CREATE POLICY "exams_authenticated_update"
  ON public.exams FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "exams_authenticated_delete"
  ON public.exams FOR DELETE TO authenticated USING (true);

CREATE POLICY "answer_keys_authenticated_select"
  ON public.answer_keys FOR SELECT TO authenticated USING (true);
CREATE POLICY "answer_keys_authenticated_insert"
  ON public.answer_keys FOR INSERT TO authenticated WITH CHECK (true);
CREATE POLICY "answer_keys_authenticated_update"
  ON public.answer_keys FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "answer_keys_authenticated_delete"
  ON public.answer_keys FOR DELETE TO authenticated USING (true);

CREATE POLICY "submissions_authenticated_select"
  ON public.submissions FOR SELECT TO authenticated USING (true);
CREATE POLICY "submissions_authenticated_insert"
  ON public.submissions FOR INSERT TO authenticated WITH CHECK (true);
CREATE POLICY "submissions_authenticated_update"
  ON public.submissions FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "submissions_authenticated_delete"
  ON public.submissions FOR DELETE TO authenticated USING (true);

-- 7. Private Storage Bucket & storage.objects RLS (warped-sheets)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'warped-sheets',
  'warped-sheets',
  false,
  2097152,
  ARRAY['image/jpeg']::text[]
)
ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

CREATE POLICY "warped_sheets_authenticated_select"
  ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'warped-sheets');

CREATE POLICY "warped_sheets_authenticated_insert"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'warped-sheets');

CREATE POLICY "warped_sheets_authenticated_update"
  ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'warped-sheets')
  WITH CHECK (bucket_id = 'warped-sheets');

CREATE POLICY "warped_sheets_authenticated_delete"
  ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'warped-sheets');
