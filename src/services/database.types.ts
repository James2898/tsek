export const WARPED_SHEETS_BUCKET = "warped-sheets" as const;
export const WARPED_SHEET_MAX_BYTES = 2_097_152 as const;
export const WARPED_SHEET_MIME_TYPES = ["image/jpeg"] as const;
export const MIN_ITEM_COUNT = 1 as const;
export const MAX_ITEM_COUNT = 60 as const;
export const RAW_SUBMISSION_ANSWER_COUNT = 60 as const;

export type ExamLayout = "zg60";
export type AnswerChoice = "A" | "B" | "C" | "D";
export type ExamSet = "A" | "B" | "C" | "D";
export type SubmissionStatus = "ok" | "flagged" | "resolved" | "rejected";

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export interface Database {
  public: {
    Tables: {
      students: {
        Row: {
          id: string;
          name: string;
          section: string;
          qr_value: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          name: string;
          section: string;
          qr_value: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          name?: string;
          section?: string;
          qr_value?: string;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      exams: {
        Row: {
          id: string;
          title: string;
          subject: string;
          layout: ExamLayout;
          item_count: number;
          photos_cleared_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          title: string;
          subject?: string;
          layout?: ExamLayout;
          item_count: number;
          photos_cleared_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          title?: string;
          subject?: string;
          layout?: ExamLayout;
          item_count?: number;
          photos_cleared_at?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      answer_keys: {
        Row: {
          id: string;
          exam_id: string;
          set: ExamSet;
          answers: AnswerChoice[];
          updated_at: string;
        };
        Insert: {
          id?: string;
          exam_id: string;
          set: ExamSet;
          answers: AnswerChoice[];
          updated_at?: string;
        };
        Update: {
          id?: string;
          exam_id?: string;
          set?: ExamSet;
          answers?: AnswerChoice[];
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_answer_keys_exam";
            columns: ["exam_id"];
            isOneToOne: false;
            referencedRelation: "exams";
            referencedColumns: ["id"];
          },
        ];
      };
      submissions: {
        Row: {
          id: string;
          exam_id: string;
          student_id: string | null;
          set: ExamSet | null;
          answers: string[];
          per_bubble_confidence: Json;
          score_raw: number;
          score_pct: number;
          status: SubmissionStatus;
          flags: string[];
          warped_image_path: string | null;
          source_filename: string | null;
          exif_captured_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          exam_id: string;
          student_id?: string | null;
          set?: ExamSet | null;
          answers: string[];
          per_bubble_confidence?: Json;
          score_raw?: number;
          score_pct?: number;
          status: SubmissionStatus;
          flags?: string[];
          warped_image_path?: string | null;
          source_filename?: string | null;
          exif_captured_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          exam_id?: string;
          student_id?: string | null;
          set?: ExamSet | null;
          answers?: string[];
          per_bubble_confidence?: Json;
          score_raw?: number;
          score_pct?: number;
          status?: SubmissionStatus;
          flags?: string[];
          warped_image_path?: string | null;
          source_filename?: string | null;
          exif_captured_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_submissions_exam";
            columns: ["exam_id"];
            isOneToOne: false;
            referencedRelation: "exams";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_submissions_student";
            columns: ["student_id"];
            isOneToOne: false;
            referencedRelation: "students";
            referencedColumns: ["id"];
          },
        ];
      };
    };
    Views: Record<string, never>;
    Functions: Record<string, never>;
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
}

export type StudentRow = Database["public"]["Tables"]["students"]["Row"];
export type StudentInsert = Database["public"]["Tables"]["students"]["Insert"];
export type StudentUpdate = Database["public"]["Tables"]["students"]["Update"];

export type ExamRow = Database["public"]["Tables"]["exams"]["Row"];
export type ExamInsert = Database["public"]["Tables"]["exams"]["Insert"];
export type ExamUpdate = Database["public"]["Tables"]["exams"]["Update"];

export type AnswerKeyRow = Database["public"]["Tables"]["answer_keys"]["Row"];
export type AnswerKeyInsert = Database["public"]["Tables"]["answer_keys"]["Insert"];
export type AnswerKeyUpdate = Database["public"]["Tables"]["answer_keys"]["Update"];

export type SubmissionRow = Database["public"]["Tables"]["submissions"]["Row"];
export type SubmissionInsert = Database["public"]["Tables"]["submissions"]["Insert"];
export type SubmissionUpdate = Database["public"]["Tables"]["submissions"]["Update"];
