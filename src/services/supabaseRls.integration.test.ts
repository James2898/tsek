import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WARPED_SHEETS_BUCKET, type Database } from "@/services/database.types";
import { toDomainDbError } from "@/services/postgresErrors";
import { createSupabaseClient, type TypedSupabaseClient } from "@/services/supabaseClient";

const liveUrl = process.env.SUPABASE_TEST_URL?.trim() ?? "";
const liveAnonKey = process.env.SUPABASE_TEST_ANON_KEY?.trim() ?? "";
const liveServiceRoleKey = process.env.SUPABASE_TEST_SERVICE_ROLE_KEY?.trim() ?? "";
const hasAnonSupabaseTestEnv = Boolean(liveUrl && liveAnonKey);
const hasLiveSupabaseTestEnv = Boolean(liveUrl && liveAnonKey && liveServiceRoleKey);

// Minimal valid 1x1 JPEG bytes for private storage bucket round-trip verification.
const MINIMAL_JPEG_BYTES = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01,
  0x00, 0x01, 0x00, 0x00, 0xff, 0xdb, 0x00, 0x43, 0x00, 0x08, 0x06, 0x06, 0x07, 0x06, 0x05, 0x08,
  0x07, 0x07, 0x07, 0x09, 0x09, 0x08, 0x0a, 0x0c, 0x14, 0x0d, 0x0c, 0x0b, 0x0b, 0x0c, 0x19, 0x12,
  0x13, 0x0f, 0x14, 0x1d, 0x1a, 0x1f, 0x1e, 0x1d, 0x1a, 0x1c, 0x1c, 0x20, 0x24, 0x2e, 0x27, 0x20,
  0x22, 0x2c, 0x23, 0x1c, 0x1c, 0x28, 0x37, 0x29, 0x2c, 0x30, 0x31, 0x34, 0x34, 0x34, 0x1f, 0x27,
  0x39, 0x3d, 0x38, 0x32, 0x3c, 0x2e, 0x33, 0x34, 0x32, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01,
  0x00, 0x01, 0x01, 0x01, 0x11, 0x00, 0xff, 0xc4, 0x00, 0x1f, 0x00, 0x00, 0x01, 0x05, 0x01, 0x01,
  0x01, 0x01, 0x01, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x01, 0x02, 0x03, 0x04,
  0x05, 0x06, 0x07, 0x08, 0x09, 0x0a, 0x0b, 0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f,
  0x00, 0xfb, 0xd5, 0x00, 0x00, 0x00, 0x00, 0xff, 0xd9,
]);

const PROBE_UUID = "00000000-0000-4000-8000-000000000000";

function makeSixtyAnswers(fill = "A"): string[] {
  return Array.from({ length: 60 }, () => fill);
}

describe.runIf(hasAnonSupabaseTestEnv)("RED-2 (Anon): Live Supabase Table & Storage Denial", () => {
  let anonClient: TypedSupabaseClient;

  beforeAll(() => {
    anonClient = createSupabaseClient(
      {
        VITE_SUPABASE_URL: liveUrl,
        VITE_SUPABASE_PUBLISHABLE_KEY: liveAnonKey,
      },
      { auth: { persistSession: false, autoRefreshToken: false } },
    );
  });

  it("denies anon SELECT, INSERT, UPDATE, and DELETE on all 4 tables", async () => {
    const tables = ["students", "exams", "answer_keys", "submissions"] as const;

    for (const table of tables) {
      const sel = await anonClient.from(table).select("*");
      expect(sel.data).toBeNull();
      expect(sel.error).not.toBeNull();
      const mapped = toDomainDbError(sel.error);
      expect(["RLS_DENIED", "AUTH_REQUIRED"]).toContain(mapped.code);
    }

    const insStudent = await anonClient.from("students").insert({
      name: "Anon Probe",
      section: "X",
      qr_value: `ANON-PROBE-${Date.now()}`,
    });
    expect(insStudent.error).not.toBeNull();
    expect(["RLS_DENIED", "AUTH_REQUIRED"]).toContain(toDomainDbError(insStudent.error).code);

    const updExam = await anonClient
      .from("exams")
      .update({ title: "Anon Tamper" })
      .eq("id", PROBE_UUID);
    expect(updExam.error).not.toBeNull();
    expect(["RLS_DENIED", "AUTH_REQUIRED"]).toContain(toDomainDbError(updExam.error).code);

    const delKey = await anonClient.from("answer_keys").delete().eq("id", PROBE_UUID);
    expect(delKey.error).not.toBeNull();
    expect(["RLS_DENIED", "AUTH_REQUIRED"]).toContain(toDomainDbError(delKey.error).code);

    const delSub = await anonClient.from("submissions").delete().eq("id", PROBE_UUID);
    expect(delSub.error).not.toBeNull();
    expect(["RLS_DENIED", "AUTH_REQUIRED"]).toContain(toDomainDbError(delSub.error).code);
  });

  it("denies anon list, download, upload, and remove on warped-sheets bucket", async () => {
    const probePath = `${PROBE_UUID}/${PROBE_UUID}.jpg`;

    const listed = await anonClient.storage.from(WARPED_SHEETS_BUCKET).list(PROBE_UUID);
    expect(listed.data?.length ?? 0).toBe(0);

    const downloaded = await anonClient.storage.from(WARPED_SHEETS_BUCKET).download(probePath);
    expect(downloaded.data).toBeNull();
    expect(downloaded.error).not.toBeNull();

    const uploaded = await anonClient.storage
      .from(WARPED_SHEETS_BUCKET)
      .upload(`${PROBE_UUID}/anon-probe.jpg`, MINIMAL_JPEG_BYTES, {
        contentType: "image/jpeg",
      });
    expect(uploaded.error).not.toBeNull();

    const removed = await anonClient.storage.from(WARPED_SHEETS_BUCKET).remove([probePath]);
    expect((removed.data?.length ?? 0) === 0 || removed.error !== null).toBe(true);
  });
});

describe.runIf(hasLiveSupabaseTestEnv)(
  "RED-2 (Authenticated): Live Supabase Teacher CRUD, Seeded Anon Denial & Storage Round-Trip",
  () => {
    let adminClient: TypedSupabaseClient;
    let anonClient: TypedSupabaseClient;
    let teacherClient: TypedSupabaseClient;
    let ephemeralUserId: string | null = null;
    let seededStudentId: string | null = null;
    let seededExamId: string | null = null;
    let seededAnswerKeyId: string | null = null;
    let seededSubmissionId: string | null = null;
    let uploadedObjectPath: string | null = null;

    beforeAll(async () => {
      const env = {
        VITE_SUPABASE_URL: liveUrl,
        VITE_SUPABASE_PUBLISHABLE_KEY: liveAnonKey,
      };

      adminClient = createClient<Database>(liveUrl, liveServiceRoleKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      anonClient = createSupabaseClient(env, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      teacherClient = createSupabaseClient(env, {
        auth: { persistSession: false, autoRefreshToken: false },
      });

      const uniqueSuffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const email = `tsek-rls-test-${uniqueSuffix}@example.com`;
      const password = `TsekTest!${uniqueSuffix}#9`;

      const { data: createdUser, error: createUserError } =
        await adminClient.auth.admin.createUser({
          email,
          password,
          email_confirm: true,
        });
      if (createUserError || !createdUser.user) {
        throw new Error(`Failed to create ephemeral auth user: ${createUserError?.message}`);
      }
      ephemeralUserId = createdUser.user.id;

      const { error: signInError } = await teacherClient.auth.signInWithPassword({
        email,
        password,
      });
      if (signInError) {
        throw new Error(`Failed to sign in ephemeral auth user: ${signInError.message}`);
      }

      const { data: student, error: studentErr } = await teacherClient
        .from("students")
        .insert({
          name: "QA Fictional Student",
          section: "10-Test",
          qr_value: `TSEK-QA-RLS-${uniqueSuffix}`,
        })
        .select()
        .single();
      if (studentErr || !student) {
        throw new Error(`Failed to seed student: ${studentErr?.message}`);
      }
      seededStudentId = student.id;

      const { data: exam, error: examErr } = await teacherClient
        .from("exams")
        .insert({
          title: `QA RLS Exam ${uniqueSuffix}`,
          subject: "Science",
          layout: "zg60",
          item_count: 5,
        })
        .select()
        .single();
      if (examErr || !exam) {
        throw new Error(`Failed to seed exam: ${examErr?.message}`);
      }
      seededExamId = exam.id;

      const { data: answerKey, error: keyErr } = await teacherClient
        .from("answer_keys")
        .insert({
          exam_id: exam.id,
          set: "A",
          answers: ["A", "B", "C", "D", "A"],
        })
        .select()
        .single();
      if (keyErr || !answerKey) {
        throw new Error(`Failed to seed answer_key: ${keyErr?.message}`);
      }
      seededAnswerKeyId = answerKey.id;

      const { data: submission, error: subErr } = await teacherClient
        .from("submissions")
        .insert({
          exam_id: exam.id,
          student_id: student.id,
          set: "A",
          answers: makeSixtyAnswers("A"),
          status: "ok",
          score_raw: 5,
          score_pct: 100,
        })
        .select()
        .single();
      if (subErr || !submission) {
        throw new Error(`Failed to seed submission: ${subErr?.message}`);
      }
      seededSubmissionId = submission.id;

      uploadedObjectPath = `${exam.id}/${submission.id}.jpg`;
      const { error: uploadErr } = await teacherClient.storage
        .from(WARPED_SHEETS_BUCKET)
        .upload(uploadedObjectPath, MINIMAL_JPEG_BYTES, {
          contentType: "image/jpeg",
          upsert: false,
        });
      if (uploadErr) {
        throw new Error(`Failed to seed storage object: ${uploadErr.message}`);
      }
    });

    afterAll(async () => {
      try {
        if (uploadedObjectPath) {
          await adminClient.storage.from(WARPED_SHEETS_BUCKET).remove([uploadedObjectPath]);
        }
        if (seededSubmissionId) {
          await adminClient.from("submissions").delete().eq("id", seededSubmissionId);
        }
        if (seededAnswerKeyId) {
          await adminClient.from("answer_keys").delete().eq("id", seededAnswerKeyId);
        }
        if (seededExamId) {
          await adminClient.from("exams").delete().eq("id", seededExamId);
        }
        if (seededStudentId) {
          await adminClient.from("students").delete().eq("id", seededStudentId);
        }
      } finally {
        if (ephemeralUserId) {
          await adminClient.auth.admin.deleteUser(ephemeralUserId);
        }
      }
    });

    it("denies anon access to seeded rows and seeded warped-sheets object", async () => {
      const selStudents = await anonClient.from("students").select("*");
      expect(selStudents.data).toBeNull();
      expect(selStudents.error).not.toBeNull();

      const downloaded = await anonClient.storage
        .from(WARPED_SHEETS_BUCKET)
        .download(uploadedObjectPath!);
      expect(downloaded.data).toBeNull();
      expect(downloaded.error).not.toBeNull();
    });

    it("enforces DB UNIQUE (23505), CHECK (23514), and authenticated Storage JPEG round-trip", async () => {
      const { data: studentRow } = await teacherClient
        .from("students")
        .select("qr_value")
        .eq("id", seededStudentId!)
        .single();

      const dup = await teacherClient.from("students").insert({
        name: "Duplicate QR Student",
        section: "10-Test",
        qr_value: studentRow!.qr_value,
      });
      expect(dup.error).not.toBeNull();
      expect(toDomainDbError(dup.error).code).toBe("UNIQUE_VIOLATION");

      const badExam = await teacherClient.from("exams").insert({
        title: "Invalid Count Exam",
        layout: "zg60",
        item_count: 61,
      });
      expect(badExam.error).not.toBeNull();
      expect(toDomainDbError(badExam.error).code).toBe("CHECK_VIOLATION");

      const badSub = await teacherClient.from("submissions").insert({
        exam_id: seededExamId!,
        answers: Array.from({ length: 59 }, () => "A"),
        status: "ok",
      });
      expect(badSub.error).not.toBeNull();
      expect(toDomainDbError(badSub.error).code).toBe("CHECK_VIOLATION");

      const downloaded = await teacherClient.storage
        .from(WARPED_SHEETS_BUCKET)
        .download(uploadedObjectPath!);
      expect(downloaded.error).toBeNull();
      expect(downloaded.data).not.toBeNull();
      const bytes = new Uint8Array(await downloaded.data!.arrayBuffer());
      expect(bytes.byteLength).toBe(MINIMAL_JPEG_BYTES.byteLength);

      const pngUpload = await teacherClient.storage
        .from(WARPED_SHEETS_BUCKET)
        .upload(`${seededExamId}/invalid.png`, new Uint8Array([0x89, 0x50, 0x4e, 0x47]), {
          contentType: "image/png",
        });
      expect(pngUpload.error).not.toBeNull();
    });
  },
);
