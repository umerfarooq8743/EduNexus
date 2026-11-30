import { Suspense } from 'react';
import { SetPasswordForm } from '@/components/set-password-form';

export const metadata = { title: 'Activate account' };

export default function AcceptInvitationPage() {
  return (
    <Suspense>
      <SetPasswordForm mode="invite" />
    </Suspense>
  );
}
