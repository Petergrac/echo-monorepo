"use client";

import axios from "axios";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

interface ApiErrorBody {
  message?: string | string[];
}

interface LoginErrors {
  identifier?: string;
  password?: string;
  form?: string;
}

const inputClass =
  "w-full rounded-lg border border-neutral-800 bg-neutral-950 px-3.5 py-2.5 text-sm text-white outline-none transition-colors placeholder:text-neutral-600 focus:border-sky-500 focus:ring-1 focus:ring-sky-500/40";

const LoginPage = () => {
  const router = useRouter();

  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [errors, setErrors] = useState<LoginErrors>({});

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    const value = identifier.trim();

    if (!value) {
      setErrors({ identifier: "Enter your email or username" });
      return;
    }
    if (password.length < 8) {
      setErrors({ password: "Password must be at least 8 characters" });
      return;
    }

    setErrors({});
    setIsLoading(true);

    try {
      const body = value.includes("@")
        ? { email: value, password }
        : { username: value, password };

      //* Raw axios on purpose: a 401 here means bad credentials, not an
      //* expired session, so the refresh interceptor must not run.
      await axios.post("/api/backend/auth/login", body);
      router.push("/feed");
    } catch (error) {
      if (axios.isAxiosError(error)) {
        const data = error.response?.data as ApiErrorBody | undefined;
        const message = Array.isArray(data?.message)
          ? data.message[0]
          : data?.message;

        setErrors({ form: message ?? "Could not sign in" });
      } else {
        setErrors({ form: "Could not sign in" });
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

        <h1 className="mt-10 text-xl font-semibold text-white">Sign in</h1>

        <form className="mt-6 space-y-5" onSubmit={handleSubmit} noValidate>
          <div className="space-y-2">
            <label
              htmlFor="identifier"
              className="block text-sm font-medium text-neutral-300"
            >
              Email or username
            </label>
            <input
              id="identifier"
              type="text"
              autoComplete="username"
              value={identifier}
              onChange={(event) => {
                setIdentifier(event.target.value);
                setErrors((previous) => ({
                  ...previous,
                  identifier: undefined,
                  form: undefined,
                }));
              }}
              className={inputClass}
            />
            {errors.identifier && (
              <p className="text-sm text-red-400">{errors.identifier}</p>
            )}
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label
                htmlFor="password"
                className="block text-sm font-medium text-neutral-300"
              >
                Password
              </label>
              <Link
                href="/forgot-password"
                className="text-xs text-sky-500 hover:text-sky-400"
              >
                Forgot password?
              </Link>
            </div>
            <div className="relative">
              <input
                id="password"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                value={password}
                onChange={(event) => {
                  setPassword(event.target.value);
                  setErrors((previous) => ({
                    ...previous,
                    password: undefined,
                    form: undefined,
                  }));
                }}
                className={`${inputClass} pr-14`}
              />
              <button
                type="button"
                onClick={() => setShowPassword((visible) => !visible)}
                aria-pressed={showPassword}
                className="absolute inset-y-0 right-3 flex items-center text-xs font-medium text-neutral-400 hover:text-white"
              >
                {showPassword ? "Hide" : "Show"}
              </button>
            </div>
            {errors.password && (
              <p className="text-sm text-red-400">{errors.password}</p>
            )}
          </div>

          {errors.form && <p className="text-sm text-red-400">{errors.form}</p>}

          <button
            type="submit"
            disabled={isLoading}
            className="w-full rounded-lg bg-sky-500 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-sky-600 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isLoading ? "Signing in" : "Sign in"}
          </button>
        </form>

        <p className="mt-6 text-sm text-neutral-400">
          Don&apos;t have an account?{" "}
          <Link
            href="/register"
            className="font-medium text-sky-500 hover:text-sky-400"
          >
            Create one
          </Link>
        </p>
      </div>
    </div>
  );
};

export default LoginPage;
