import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/services/database.types";
import { isForeignKeyDeleteRestricted, toDomainDbError } from "@/services/postgresErrors";
import { createSupabaseClient, type TypedSupabaseClient } from "@/services/supabaseClient";

const liveUrl = process.env.SUPABASE_TEST_URL?.trim() ?? "";
const liveAnonKey = process.env.SUPABASE_TEST_ANON_KEY?.trim() ?? "";
const liveServiceRoleKey = process.env.SUPABASE_TEST_SERVICE_ROLE_KEY?.trim() ?? "";
const hasLiveSupabaseTestEnv = Boolean(liveUrl && liveAnonKey && liveServiceRoleKey);

describe.runIf(hasLiveSupabaseTestEnv)(
  "RED-3: Live Supabase Student ON DELETE RESTRICT (23503)",
  () => {
    let adminClient: TypedSupabaseClient;
    let teacherClient: TypedSupabaseClient;
    let ephemeralUserId: string | null = null;
    let studentId: string | null = null;
    let examId: string | null = null;
    let submissionId: string | null = null;

    beforeAll(async () => {
      adminClient = createClient<Database>(liveUrl, liveServiceRoleKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      teacherClient = createSupabaseClient(
        {
          VITE_SUPABASE_URL: liveUrl,
          VITE_SUPABASE_PUBLISHABLE_KEY: liveAnonKey,
        },
        { auth: { persistSession: false, autoRefreshToken: false } },
      );

      const uniqueSuffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const email = `tsek-fk-test-${uniqueSuffix}@example.com`;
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
          name: "QA Restricted Student",
          section: "10-Restrict",
          qr_value: `TSEK-QA-FK-${uniqueSuffix}`,
        })
        .select()
        .single();
      if (studentErr || !student) {
        throw new Error(`Failed to seed student: ${studentErr?.message}`);
      }
      studentId = student.id;

      const { data: exam, error: examErr } = await teacherClient
        .from("exams")
        .insert({
          title: `QA FK Exam ${uniqueSuffix}`,
          layout: "zg60",
          item_count: 10,
        })
        .select()
        .single();
      if (examErr || !exam) {
        throw new Error(`Failed to seed exam: ${examErr?.message}`);
      }
      examId = exam.id;

      const { data: submission, error: subErr } = await teacherClient
        .from("submissions")
        .insert({
          exam_id: exam.id,
          student_id: student.id,
          set: "A",
          answers: Array.from({ length: 60 }, () => "A"),
          status: "ok",
        })
        .select()
        .single();
      if (subErr || !submission) {
        throw new Error(`Failed to seed submission: ${subErr?.message}`);
      }
      submissionId = submission.id;
    });

    afterAll(async () => {
      try {
        if (submissionId) {
          await adminClient.from("submissions").delete().eq("id", submissionId);
        }
        if (examId) {
          await adminClient.from("exams").delete().eq("id", examId);
        }
        if (studentId) {
          await adminClient.from("students").delete().eq("id", studentId);
        }
      } finally {
        if (ephemeralUserId) {
          await adminClient.auth.admin.deleteUser(ephemeralUserId);
        }
      }
    });

    it("rejects hard-deleting a Student referenced by a Submission with SQLSTATE 23503 and preserves the row", async () => {
      const del = await teacherClient.from("students").delete().eq("id", studentId!);

      expect(del.error).not.toBeNull();
      expect(isForeignKeyDeleteRestricted(del.error)).toBe(true);

      const mapped = toDomainDbError(del.error);
      expect(mapped.code).toBe("FOREIGN_KEY_VIOLATION");
      expect(mapped.sqlState).toBe("23503");
      expect(mapped.httpStatus).toBe(409);

      const verify = await teacherClient
        .from("students")
        .select("id")
        .eq("id", studentId!)
        .single();
      expect(verify.error).toBeNull();
      expect(verify.data?.id).toBe(studentId);
    });
  },
);
