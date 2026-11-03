import Link from "next/link";
import { ApiError, serverApi } from "@/lib/server/api";

interface VerifyEmailPageProps {
  searchParams: Promise<{ token?: string }>;
}

const Shell = ({ children }: { children: React.ReactNode }) => (
  <div className="flex min-h-screen justify-center bg-black px-4 py-12">
    <div className="my-auto w-full max-w-sm">
      <span className="text-2xl font-semibold tracking-tight text-white">
        Echo
      </span>
      <div className="mt-10 space-y-3">{children}</div>
    </div>
  </div>
);

const backToLogin = (
  <Link
    href="/login"
    className="inline-block text-sm font-medium text-sky-500 hover:text-sky-400"
  >
    Back to sign in
  </Link>
);

export default async function VerifyEmailPage({
  searchParams,
}: VerifyEmailPageProps) {
  const { token } = await searchParams;

  if (!token) {
    return (
      <Shell>
        <h1 className="text-xl font-semibold text-white">Missing token</h1>
        <p className="text-sm text-neutral-400">
          This verification link is missing its token.
        </p>
        {backToLogin}
      </Shell>
    );
  }

  let verified = true;
  let errorMessage = "";
  try {
    await serverApi.get(`/auth/verify-email?token=${encodeURIComponent(token)}`);
  } catch (err) {
    verified = false;
    errorMessage =
      err instanceof ApiError
        ? err.message
        : "This verification link is invalid or has expired.";
  }

  if (verified) {
    return (
      <Shell>
        <h1 className="text-xl font-semibold text-white">Email verified</h1>
        <p className="text-sm text-neutral-400">You can sign in now.</p>
        {backToLogin}
      </Shell>
    );
  }

  return (
    <Shell>
      <h1 className="text-xl font-semibold text-white">Verification failed</h1>
      <p className="text-sm text-neutral-400">{errorMessage}</p>
      {backToLogin}
    </Shell>
  );
}
