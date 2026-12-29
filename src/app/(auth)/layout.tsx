import { PlainShell } from "@/components/layout/PlainShell";

/** Sign-in and access link: no navigation. */
export default function AuthLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <PlainShell className="max-w-md">{children}</PlainShell>;
}
