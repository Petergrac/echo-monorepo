import { CheckCircle2, Sparkles, XCircle } from "lucide-react";
import Link from "next/link";
import { ApiError, serverApi } from "@/lib/server/api";

interface VerifyEmailPageProps {
  searchParams: Promise<{ token?: string }>;
}

const Shell = ({ children }: { children: React.ReactNode }) => (
  <div className="min-h-screen flex items-center justify-center p-4">
    <div className="absolute inset-0 overflow-hidden">
      <div className="absolute -top-40 -right-40 w-80 h-80 bg-purple-500 rounded-full mix-blend-multiply filter blur-xl opacity-20 animate-pulse"></div>
      <div className="absolute -bottom-40 -left-40 w-80 h-80 bg-cyan-500 rounded-full mix-blend-multiply filter blur-xl opacity-20 animate-pulse delay-1000"></div>
    </div>
    <div className="relative w-full max-w-md">
      <div className="text-center mb-8">
        <div className="flex items-center justify-center gap-2 mb-4">
          <div className="w-12 h-12 bg-linear-to-r from-cyan-500 to-purple-500 rounded-xl flex items-center justify-center">
            <Sparkles className="w-6 h-6 text-white" />
          </div>
          <h1 className="text-4xl font-bold bg-linear-to-l from-cyan-400 to-purple-400 bg-clip-text text-transparent">
            Echo
          </h1>
        </div>
      </div>
      <div className="bg-white/10 backdrop-blur-lg border border-white/20 rounded-2xl shadow-2xl p-8 text-center space-y-4">
        {children}
      </div>
    </div>
  </div>
);

export default async function VerifyEmailPage({ searchParams }: VerifyEmailPageProps) {
  const { token } = await searchParams;

  if (!token) {
    return (
      <Shell>
        <XCircle className="w-12 h-12 text-red-400 mx-auto" />
        <h2 className="text-2xl font-semibold text-white">Missing Token</h2>
        <p className="text-slate-300">
          This verification link is missing its token.
        </p>
        <Link href="/login" className="text-cyan-400 hover:text-cyan-300 transition-colors">
          Back to login
        </Link>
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
      err instanceof ApiError ? err.message : "This verification link is invalid or has expired.";
  }

  if (verified) {
    return (
      <Shell>
        <CheckCircle2 className="w-12 h-12 text-emerald-400 mx-auto" />
        <h2 className="text-2xl font-semibold text-white">Email Verified</h2>
        <p className="text-slate-300">Your email has been verified successfully.</p>
        <Link href="/login" className="text-cyan-400 hover:text-cyan-300 transition-colors">
          Continue to login
        </Link>
      </Shell>
    );
  }

  return (
    <Shell>
      <XCircle className="w-12 h-12 text-red-400 mx-auto" />
      <h2 className="text-2xl font-semibold text-white">Verification Failed</h2>
      <p className="text-slate-300">{errorMessage}</p>
      <Link href="/login" className="text-cyan-400 hover:text-cyan-300 transition-colors">
        Back to login
      </Link>
    </Shell>
  );
}
