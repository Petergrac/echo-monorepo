import ProfileClient from "@/components/profile/ProfileClient";
import { normalizeUsername } from "@/lib/routes";
import { Metadata } from "next";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ username: string }>;
}): Promise<Metadata> {
  const { username } = await params;
  return {
    title: normalizeUsername(username).toUpperCase(),
  };
}
export default async function UserProfileLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ username: string }>;
}) {
  const { username } = await params;
  return (
    <ProfileClient username={normalizeUsername(username)}>
      {children}
    </ProfileClient>
  );
}
