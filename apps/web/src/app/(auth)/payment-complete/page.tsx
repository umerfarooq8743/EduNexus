import { CircleCheck, CircleX } from 'lucide-react';

/**
 * Where the payment provider sends a guardian after an online fee payment. It only says thanks: the
 * payment is recorded from the provider's signed webhook, never from this page or its query string.
 */
export default async function PaymentCompletePage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const { status } = await searchParams;
  const success = status === 'success';
  const Icon = success ? CircleCheck : CircleX;
  return (
    <div className="space-y-6 text-center">
      <div className={`mx-auto flex size-12 items-center justify-center rounded-full ${success ? 'bg-success/12' : 'bg-muted'}`}>
        <Icon className={`size-6 ${success ? 'text-success' : 'text-muted-foreground'}`} />
      </div>
      <div className="space-y-2">
        <h2 className="text-2xl font-semibold tracking-tight">{success ? 'Thank you for your payment' : 'Payment not completed'}</h2>
        <p className="text-sm text-muted-foreground">
          {success
            ? 'The school records your payment as soon as the payment provider confirms it, usually within a few minutes. You can close this page.'
            : 'No money was taken. You can use the same link again while it is valid, or pay at the school office.'}
        </p>
      </div>
    </div>
  );
}
