import "../globals.css";
import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";

import { ThemeProvider } from "@/components/providers/theme-provider";
import LeftBar from "@/components/layout/LeftBarContent";
import RightBar from "@/components/layout/RightBar";
import { SidebarProvider } from "@/components/ui/sidebar";
import Sidebar from "@/components/layout/Sidebar";
import { AuthProvider } from "@/components/providers/AuthProvider";
import { Toaster } from "@/components/ui/sonner";
import QueryProvider from "@/components/providers/QueryProvider";
import { NotificationPermission } from "@/components/websocket/WebsocketInitializer";
import { getServerUser } from "@/lib/server/user";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Echo Application | Home",
  manifest: '/manifest.json',
  description: "Join million users and enjoy other people's posts and stories and share your own.",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  //* Resolved here so the shell paints the real user: no client auth gate, no
  //* full-page skeleton swap after first paint.
  const user = await getServerUser();

  return (
    <html lang="en" suppressHydrationWarning>
      <link rel="icon" href="/echoIcon.png" />
      <body
        className={`${geistSans.variable} w-full  mx-auto justify-center h-screen overflow-hidden ${geistMono.variable} antialiased`}
      >
        {" "}
        <ThemeProvider
          attribute="class"
          defaultTheme="dark"
          enableSystem
          disableTransitionOnChange
        >
          <AuthProvider initialUser={user}>
            <QueryProvider>
              <NotificationPermission />
              <SidebarProvider>
                <div className="flex justify-center w-full mx-auto md:max-w-120">
                  <div className="sm:hidden">
                    <Sidebar />
                  </div>
                  <div className="hidden sm:block shrink-0">
                    <LeftBar />
                  </div>

                  <main className="flex-1 min-w-0 sm:min-w-150 h-screen overflow-y-auto">
                    {children}
                  </main>
                  <RightBar />
                </div>
              </SidebarProvider>
              <Toaster position="top-center" richColors={true} />
            </QueryProvider>
          </AuthProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
