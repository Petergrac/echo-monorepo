"use client";

import axios from "axios";
import Link from "next/link";
import { useState, type FormEvent } from "react";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const inputClass =
  "w-full rounded-lg border border-neutral-800 bg-neutral-950 px-3.5 py-2.5 text-sm text-white outline-none transition-colors placeholder:text-neutral-600 focus:border-sky-500 focus:ring-1 focus:ring-sky-500/40";

const ForgotPasswordPage = () => {
  const [email, setEmail] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState("");

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    const value = email.trim();

    if (!value) {
      setError("Enter your email");
      return;
    }
    if (!EMAIL_PATTERN.test(value)) {
      setError("Enter a valid email");
      return;
    }

    setIsLoading(true);
    setError("");

    try {
      await axios.post("/api/backend/auth/request-password-reset", {
        email: value,
      });
      //* Backend always returns a generic success message to prevent email
      //* enumeration — show the same generic state regardless of outcome.
      setSubmitted(true);
    } catch (err) {
      //* Only a request that never reached the server is worth surfacing.
      if (axios.isAxiosError(err) && !err.response) {
        setError("Could not send the email. Try again.");
      } else {
        setSubmitted(true);
      }
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen justify-center bg-black px-4 py-12">
      <div className="my-auto w-full max-w-sm">
        <span className="text-2xl font-semibold tracking-tight text-white">
          Echo
        </span>

        <h1 className="mt-10 text-xl font-semibold text-white">
          Reset password
        </h1>

        {submitted ? (
          <>
            <p className="mt-4 text-sm text-neutral-400">
              If that email exists, a reset link is on its way.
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
                htmlFor="email"
                className="block text-sm font-medium text-neutral-300"
              >
                Email
              </label>
              <input
                id="email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(event) => {
                  setEmail(event.target.value);
                  setError("");
                }}
                className={inputClass}
              />
              {error && <p className="text-sm text-red-400">{error}</p>}
            </div>

            <button
              type="submit"
              disabled={isLoading}
              className="w-full rounded-lg bg-sky-500 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-sky-600 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isLoading ? "Sending" : "Send reset link"}
            </button>

            <Link
              href="/login"
              className="block text-center text-sm text-neutral-400 hover:text-white"
            >
              Back to sign in
            </Link>
          </form>
        )}
      </div>
    </div>
  );
};

export default ForgotPasswordPage;
