"use client";

import axios from "axios";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState, type FormEvent } from "react";

interface ApiErrorBody {
  message?: string | string[];
}

const inputClass =
  "w-full rounded-lg border border-neutral-800 bg-neutral-950 px-3.5 py-2.5 text-sm text-white outline-none transition-colors placeholder:text-neutral-600 focus:border-sky-500 focus:ring-1 focus:ring-sky-500/40";

const toggleClass =
  "absolute inset-y-0 right-3 flex items-center text-xs font-medium text-neutral-400 hover:text-white";

const Shell = ({ children }: { children: React.ReactNode }) => (
  <div className="flex min-h-screen justify-center bg-black px-4 py-12">
    <div className="my-auto w-full max-w-sm">
      <span className="text-2xl font-semibold tracking-tight text-white">
        Echo
      </span>
      {children}
    </div>
  </div>
);

const ResetPasswordForm = () => {
  const router = useRouter();
  const searchParams = useSearchParams();
  const token = searchParams.get("token") ?? "";

  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!success) return;

    const timer = setTimeout(() => router.push("/login"), 2000);
    return () => clearTimeout(timer);
  }, [success, router]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (!token) {
      setError("This reset link is missing its token. Request a new one.");
      return;
    }
    if (password.length < 8) {
      setError("Password must be at least 8 characters");
      return;
    }
    if (password !== confirmPassword) {
      setError("Passwords do not match");
      return;
    }

    setIsLoading(true);
    setError("");

    try {
      await axios.post("/api/backend/auth/reset-password", {
        token,
        newPassword: password,
      });
      setSuccess(true);
    } catch (err) {
      const data = axios.isAxiosError(err)
        ? (err.response?.data as ApiErrorBody | undefined)
        : undefined;
      const message = Array.isArray(data?.message)
        ? data.message[0]
        : data?.message;

      setError(
        message ??
          "This reset link is invalid or has expired. Request a new one.",
      );
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <>
      <h1 className="mt-10 text-xl font-semibold text-white">New password</h1>

        {success ? (
          <>
            <p className="mt-4 text-sm text-neutral-400">
              Password updated. Redirecting to sign in…
            </p>
            <Link
              href="/login"
              className="mt-6 inline-block text-sm font-medium text-sky-500 hover:text-sky-400"
            >
              Back to sign in
            </Link>
          </>
        ) : (
          <form className="mt-6 space-y-5" onSubmit={handleSubmit} noValidate>
            <div className="space-y-2">
              <label
                htmlFor="password"
                className="block text-sm font-medium text-neutral-300"
              >
                New password
              </label>
              <div className="relative">
                <input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="new-password"
                  value={password}
                  onChange={(event) => {
                    setPassword(event.target.value);
                    setError("");
                  }}
                  className={`${inputClass} pr-14`}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((visible) => !visible)}
                  aria-pressed={showPassword}
                  className={toggleClass}
                >
                  {showPassword ? "Hide" : "Show"}
                </button>
              </div>
            </div>

            <div className="space-y-2">
              <label
                htmlFor="confirmPassword"
                className="block text-sm font-medium text-neutral-300"
              >
                Confirm password
              </label>
              <div className="relative">
                <input
                  id="confirmPassword"
                  type={showConfirmPassword ? "text" : "password"}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(event) => {
                    setConfirmPassword(event.target.value);
                    setError("");
                  }}
                  className={`${inputClass} pr-14`}
                />
                <button
                  type="button"
                  onClick={() => setShowConfirmPassword((visible) => !visible)}
                  aria-pressed={showConfirmPassword}
                  className={toggleClass}
                >
                  {showConfirmPassword ? "Hide" : "Show"}
                </button>
              </div>
            </div>

            {(error || !token) && (
              <p className="text-sm text-red-400">
                {error ||
                  "This reset link is missing its token. Request a new one."}
              </p>
            )}

            <button
              type="submit"
              disabled={isLoading}
              className="w-full rounded-lg bg-sky-500 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-sky-600 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isLoading ? "Updating" : "Update password"}
            </button>

            <Link
              href="/login"
              className="block text-center text-sm text-neutral-400 hover:text-white"
            >
              Back to sign in
            </Link>
          </form>
      )}
    </>
  );
};

const ResetPasswordPage = () => (
  <Shell>
    <Suspense fallback={null}>
      <ResetPasswordForm />
    </Suspense>
  </Shell>
);

export default ResetPasswordPage;
