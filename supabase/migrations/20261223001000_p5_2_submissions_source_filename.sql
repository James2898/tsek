ALTER TABLE public.submissions
  ADD COLUMN IF NOT EXISTS source_filename text NULL;
