import { Suspense } from 'react';
import { SetPasswordForm } from '@/components/set-password-form';

export const metadata = { title: 'Reset password' };

export default function ResetPasswordPage() {
  return (
    <Suspense>
      <SetPasswordForm mode="reset" />
    </Suspense>
  );
}
