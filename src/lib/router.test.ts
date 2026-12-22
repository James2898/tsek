import { describe, expect, it } from "vitest";
import {
  DEFAULT_AUTHENTICATED_ROUTE,
  LOGIN_ROUTE,
  buildLoginUrl,
  getRoutePathForNav,
  parseLocationRoute,
  validateRedirectTo,
} from "@/lib/router";

describe("router (AC-2, AC-8, RED-05)", () => {
  describe("validateRedirectTo", () => {
    it("accepts safe relative internal paths and preserves query/hash", () => {
      expect(validateRedirectTo("/exams")).toBe("/exams");
      expect(validateRedirectTo("/students?section=A")).toBe(
        "/students?section=A",
      );
      expect(validateRedirectTo("/exams/exam-123#results")).toBe(
        "/exams/exam-123#results",
      );
      expect(validateRedirectTo("/settings/")).toBe("/settings");
    });

    it("rejects external URLs, protocol-relative URLs, backslash prefixes, and /login", () => {
      expect(validateRedirectTo("https://evil.example/phish")).toBe(
        DEFAULT_AUTHENTICATED_ROUTE,
      );
      expect(validateRedirectTo("http://evil.example")).toBe(
        DEFAULT_AUTHENTICATED_ROUTE,
      );
      expect(validateRedirectTo("//evil.example/steal")).toBe(
        DEFAULT_AUTHENTICATED_ROUTE,
      );
      expect(validateRedirectTo("/\\evil.example")).toBe(
        DEFAULT_AUTHENTICATED_ROUTE,
      );
      expect(validateRedirectTo("/.//evil.example")).toBe(
        DEFAULT_AUTHENTICATED_ROUTE,
      );
      expect(validateRedirectTo("/..//evil.example")).toBe(
        DEFAULT_AUTHENTICATED_ROUTE,
      );
      expect(validateRedirectTo("/.\\/evil.example")).toBe(
        DEFAULT_AUTHENTICATED_ROUTE,
      );
      expect(validateRedirectTo("javascript:alert(1)")).toBe(
        DEFAULT_AUTHENTICATED_ROUTE,
      );
      expect(validateRedirectTo("/login")).toBe(DEFAULT_AUTHENTICATED_ROUTE);
      expect(validateRedirectTo("/login?redirectTo=/exams")).toBe(
        DEFAULT_AUTHENTICATED_ROUTE,
      );
      expect(validateRedirectTo("/exams\u0000evil")).toBe(
        DEFAULT_AUTHENTICATED_ROUTE,
      );
      expect(validateRedirectTo("")).toBe(DEFAULT_AUTHENTICATED_ROUTE);
      expect(validateRedirectTo(null)).toBe(DEFAULT_AUTHENTICATED_ROUTE);
      expect(validateRedirectTo(undefined)).toBe(DEFAULT_AUTHENTICATED_ROUTE);
    });
  });

  describe("buildLoginUrl", () => {
    it("omits redirectTo for default /exams or invalid targets, preserves valid non-default targets", () => {
      expect(buildLoginUrl()).toBe(LOGIN_ROUTE);
      expect(buildLoginUrl("/exams")).toBe(LOGIN_ROUTE);
      expect(buildLoginUrl("https://evil.example")).toBe(LOGIN_ROUTE);
      expect(buildLoginUrl("/students")).toBe(
        "/login?redirectTo=%2Fstudents",
      );
    });
  });

  describe("parseLocationRoute & getRoutePathForNav", () => {
    it("maps known workspace routes and dynamic /exams/:id", () => {
      expect(getRoutePathForNav("exams")).toBe("/exams");
      expect(getRoutePathForNav("students")).toBe("/students");
      expect(getRoutePathForNav("review")).toBe("/review");
      expect(getRoutePathForNav("exam")).toBe("/exam");
      expect(getRoutePathForNav("settings")).toBe("/settings");

      expect(parseLocationRoute("/exams")).toEqual({
        kind: "workspace",
        pathname: "/exams",
        navId: "exams",
        examId: null,
        examView: "list",
        tab: null,
        needsCanonicalReplace: false,
      });

      expect(parseLocationRoute("/exams/new")).toEqual({
        kind: "workspace",
        pathname: "/exams/new",
        navId: "exams",
        examId: null,
        examView: "new",
        tab: null,
        needsCanonicalReplace: false,
      });

      expect(parseLocationRoute("/exams/exam-42/keys")).toEqual({
        kind: "workspace",
        pathname: "/exams/exam-42/keys",
        navId: "exam",
        examId: "exam-42",
        examView: "keys",
        tab: null,
        needsCanonicalReplace: false,
      });

      expect(parseLocationRoute("/exams/exam-42", "?tab=review")).toEqual({
        kind: "workspace",
        pathname: "/exams/exam-42",
        navId: "exam",
        examId: "exam-42",
        examView: "detail",
        tab: "review",
        needsCanonicalReplace: false,
      });

      expect(parseLocationRoute("/")).toEqual({
        kind: "workspace",
        pathname: "/exams",
        navId: "exams",
        examId: null,
        examView: "list",
        tab: null,
        needsCanonicalReplace: true,
      });

      expect(parseLocationRoute("/__proto__")).toEqual({
        kind: "workspace",
        pathname: "/exams",
        navId: "exams",
        examId: null,
        examView: "list",
        tab: null,
        needsCanonicalReplace: true,
      });

      expect(
        parseLocationRoute("/login", "?redirectTo=%2Fstudents"),
      ).toEqual({
        kind: "login",
        pathname: "/login",
        redirectTo: "/students",
      });

      expect(
        parseLocationRoute("/login", "?redirectTo=https%3A%2F%2Fevil.example"),
      ).toEqual({
        kind: "login",
        pathname: "/login",
        redirectTo: "/exams",
      });
    });
  });
});
