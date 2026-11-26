import type { Metadata } from "next";
import { Geist } from "next/font/google";
import "./globals.css";
import AuthGate from "@/components/AuthGate";
import ServiceWorker from "@/components/ServiceWorker";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "PhotoMap",
  description: "A photo gallery pinned to a map by location.",
  appleWebApp: {
    capable: true,
    title: "PhotoMap",
    statusBarStyle: "black-translucent",
  },
};

export const viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#0f172a",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <ServiceWorker />
        <AuthGate>{children}</AuthGate>
      </body>
    </html>
  );
}
