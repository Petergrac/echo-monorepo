"use client";

import api from "@/lib/api/axios";
import axios from "axios";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

type SignupField =
  | "username"
  | "email"
  | "firstName"
  | "lastName"
  | "password"
  | "confirmPassword";

type SignupErrors = Partial<Record<SignupField | "form", string>>;

interface SignupForm {
  username: string;
  email: string;
  firstName: string;
  lastName: string;
  password: string;
}

interface ApiErrorBody {
  message?: string | string[];
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const SERVER_ERRORS: Record<string, { field: SignupField; message: string }> = {
  "Please provide a valid email": {
    field: "email",
    message: "Enter a valid email",
  },
  "password must be longer than or equal to 8 characters": {
    field: "password",
    message: "Password must be at least 8 characters",
  },
  "Password too weak - must contain uppercase, lowercase, and number/special char":
    {
      field: "password",
      message: "Use uppercase, lowercase, and a number or symbol",
    },
  "Username can only contain letters, numbers, underscore and hyphen": {
    field: "username",
    message: "Use letters, numbers, _ and - only",
  },
  "username must be longer than or equal to 3 characters": {
    field: "username",
    message: "Username must be at least 3 characters",
  },
  "Invalid first name": {
    field: "firstName",
    message: "First name must be at least 3 characters",
  },
  "Invalid last name": {
    field: "lastName",
    message: "Last name must be at least 3 characters",
  },
};

const inputClass =
  "w-full rounded-lg border border-neutral-800 bg-neutral-950 px-3.5 py-2.5 text-sm text-white outline-none transition-colors placeholder:text-neutral-600 focus:border-sky-500 focus:ring-1 focus:ring-sky-500/40";

const labelClass = "block text-sm font-medium text-neutral-300";

const SignUpPage = () => {
  const router = useRouter();

  const [form, setForm] = useState<SignupForm>({
    username: "",
    email: "",
    firstName: "",
    lastName: "",
    password: "",
  });
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [errors, setErrors] = useState<SignupErrors>({});

  const setField = (field: keyof SignupForm, value: string) => {
    setForm((previous) => ({ ...previous, [field]: value }));
    setErrors((previous) => ({
      ...previous,
      [field]: undefined,
      form: undefined,
    }));
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    const values = {
      username: form.username.trim(),
      email: form.email.trim(),
      firstName: form.firstName.trim(),
      lastName: form.lastName.trim(),
      password: form.password,
    };

    const nextErrors: SignupErrors = {};

    if (!values.username) nextErrors.username = "Enter a username";
    else if (values.username.length < 3) {
      nextErrors.username = "Username must be at least 3 characters";
    }
    if (!values.email) nextErrors.email = "Enter your email";
    else if (!EMAIL_PATTERN.test(values.email)) {
      nextErrors.email = "Enter a valid email";
    }
    if (!values.firstName) nextErrors.firstName = "Enter your first name";
    else if (values.firstName.length < 3) {
      nextErrors.firstName = "First name must be at least 3 characters";
    }
    if (!values.lastName) nextErrors.lastName = "Enter your last name";
    else if (values.lastName.length < 3) {
      nextErrors.lastName = "Last name must be at least 3 characters";
    }
    if (values.password.length < 8) {
      nextErrors.password = "Password must be at least 8 characters";
    }
    if (!confirmPassword) {
      nextErrors.confirmPassword = "Confirm your password";
    } else if (confirmPassword !== values.password) {
      nextErrors.confirmPassword = "Passwords do not match";
    }

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      return;
    }

    setErrors({});
    setIsLoading(true);

    try {
      //* Signup sets the auth cookies, so go straight into the app.
      await api.post("/auth/signup", values);
      router.push("/feed");
    } catch (error) {
      if (!axios.isAxiosError(error)) {
        setErrors({ form: "Could not create account" });
        return;
      }

      const status = error.response?.status;
      const data = error.response?.data as ApiErrorBody | undefined;
      const message = data?.message;

      if (status === 409 && typeof message === "string") {
        if (message.startsWith("username")) {
          setErrors({ username: "Username already taken" });
        } else {
          setErrors({ email: "Email already registered" });
        }
        return;
      }

      if (Array.isArray(message)) {
        const mapped: SignupErrors = {};

        for (const item of message) {
          for (const [key, value] of Object.entries(SERVER_ERRORS)) {
            if (item.includes(key)) {
              mapped[value.field] = value.message;
              break;
            }
          }
        }

        setErrors(
          Object.keys(mapped).length > 0
            ? mapped
            : { form: message[0] ?? "Could not create account" },
        );
        return;
      }

      setErrors({
        form:
          typeof message === "string" ? message : "Could not create account",
      });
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
          Create account
        </h1>

        <form className="mt-6 space-y-5" onSubmit={handleSubmit} noValidate>
          <div className="space-y-2">
            <label htmlFor="username" className={labelClass}>
              Username
            </label>
            <input
              id="username"
              type="text"
              autoComplete="username"
              value={form.username}
              onChange={(event) => setField("username", event.target.value)}
              className={inputClass}
            />
            {errors.username && (
              <p className="text-sm text-red-400">{errors.username}</p>
            )}
          </div>

          <div className="space-y-2">
            <label htmlFor="email" className={labelClass}>
              Email
            </label>
            <input
              id="email"
              type="email"
              autoComplete="email"
              value={form.email}
              onChange={(event) => setField("email", event.target.value)}
              className={inputClass}
            />
            {errors.email && (
              <p className="text-sm text-red-400">{errors.email}</p>
            )}
          </div>

          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
            <div className="space-y-2">
              <label htmlFor="firstName" className={labelClass}>
                First name
              </label>
              <input
                id="firstName"
                type="text"
                autoComplete="given-name"
                value={form.firstName}
                onChange={(event) => setField("firstName", event.target.value)}
                className={inputClass}
              />
              {errors.firstName && (
                <p className="text-sm text-red-400">{errors.firstName}</p>
              )}
            </div>

            <div className="space-y-2">
              <label htmlFor="lastName" className={labelClass}>
                Last name
              </label>
              <input
                id="lastName"
                type="text"
                autoComplete="family-name"
                value={form.lastName}
                onChange={(event) => setField("lastName", event.target.value)}
                className={inputClass}
              />
              {errors.lastName && (
                <p className="text-sm text-red-400">{errors.lastName}</p>
              )}
            </div>
          </div>

          <div className="space-y-2">
            <label htmlFor="password" className={labelClass}>
              Password
            </label>
            <div className="relative">
              <input
                id="password"
                type={showPassword ? "text" : "password"}
                autoComplete="new-password"
                value={form.password}
                onChange={(event) => setField("password", event.target.value)}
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

          <div className="space-y-2">
            <label htmlFor="confirmPassword" className={labelClass}>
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
                  setErrors((previous) => ({
                    ...previous,
                    confirmPassword: undefined,
                    form: undefined,
                  }));
                }}
                className={`${inputClass} pr-14`}
              />
              <button
                type="button"
                onClick={() => setShowConfirmPassword((visible) => !visible)}
                aria-pressed={showConfirmPassword}
                className="absolute inset-y-0 right-3 flex items-center text-xs font-medium text-neutral-400 hover:text-white"
              >
                {showConfirmPassword ? "Hide" : "Show"}
              </button>
            </div>
            {errors.confirmPassword && (
              <p className="text-sm text-red-400">{errors.confirmPassword}</p>
            )}
          </div>

          {errors.form && <p className="text-sm text-red-400">{errors.form}</p>}

          <button
            type="submit"
            disabled={isLoading}
            className="w-full rounded-lg bg-sky-500 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-sky-600 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isLoading ? "Creating account" : "Create account"}
          </button>
        </form>

        <p className="mt-6 text-sm text-neutral-400">
          Already have an account?{" "}
          <Link
            href="/login"
            className="font-medium text-sky-500 hover:text-sky-400"
          >
            Sign in
          </Link>
        </p>
      </div>
    </div>
  );
};

export default SignUpPage;
