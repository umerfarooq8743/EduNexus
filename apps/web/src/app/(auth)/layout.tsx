import { GraduationCap, ShieldCheck, Sparkles, Building2 } from 'lucide-react';

const highlights = [
  {
    icon: Building2,
    title: 'Every campus, one platform',
    text: 'Run multiple schools and branches with strict data isolation.',
  },
  {
    icon: Sparkles,
    title: 'Insight, not just records',
    text: 'Analytics grounded in your real academic and attendance data.',
  },
  {
    icon: ShieldCheck,
    title: 'Secure by design',
    text: 'Granular roles, audit trails and permission checks on every request.',
  },
];

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[1.05fr_1fr]">
      <aside className="relative hidden overflow-hidden bg-sidebar text-sidebar-foreground lg:flex lg:flex-col lg:justify-between lg:p-12">
        <div
          aria-hidden
          className="pointer-events-none absolute -left-32 -top-32 size-[520px] rounded-full bg-[radial-gradient(circle,oklch(0.56_0.24_293/0.35),transparent_65%)]"
        />
        <div
          aria-hidden
          className="pointer-events-none absolute -bottom-40 right-[-120px] size-[520px] rounded-full bg-[radial-gradient(circle,oklch(0.7_0.13_182/0.25),transparent_65%)]"
        />
        <div className="relative flex items-center gap-3">
          <div className="flex size-10 items-center justify-center rounded-xl bg-gradient-to-br from-primary to-violet shadow-lg shadow-violet/30">
            <GraduationCap className="size-5 text-white" />
          </div>
          <span className="text-lg font-semibold tracking-tight text-white">EduNexus</span>
        </div>
        <div className="relative max-w-md space-y-8">
          <h1 className="text-4xl font-semibold leading-tight tracking-tight text-white">
            The operating system for modern schools.
          </h1>
          <ul className="space-y-5">
            {highlights.map(({ icon: Icon, title, text }) => (
              <li key={title} className="flex gap-4">
                <div className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg bg-white/8 ring-1 ring-white/10">
                  <Icon className="size-4 text-sidebar-primary" />
                </div>
                <div>
                  <p className="font-medium text-white">{title}</p>
                  <p className="text-sm text-sidebar-muted">{text}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>
        <p className="relative text-xs text-sidebar-muted">
          © {new Date().getFullYear()} EduNexus. All rights reserved.
        </p>
      </aside>
      <main className="flex items-center justify-center px-6 py-12">
        <div className="w-full max-w-sm">{children}</div>
      </main>
    </div>
  );
}
