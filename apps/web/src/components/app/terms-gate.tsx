'use client';
import Link from 'next/link';
import * as Dialog from '@radix-ui/react-dialog';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api, type User } from '@/lib/api';
import { errorMessage, keys } from '@/lib/queries';
import { Button } from '@/components/ui/button';

/** Blocks the app until the person accepts updated terms. Cannot be dismissed. */
export function TermsGate({ me }: { me: User | undefined }) {
  const qc = useQueryClient();
  const accept = useMutation({
    mutationFn: api.acceptTerms,
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: keys.me });
      toast.success('Thanks. You are all set.');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const open = Boolean(me?.needsTermsAcceptance);
  return (
    <Dialog.Root open={open}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[60] bg-black/60" />
        <Dialog.Content
          onEscapeKeyDown={(e) => e.preventDefault()}
          onPointerDownOutside={(e) => e.preventDefault()}
          onInteractOutside={(e) => e.preventDefault()}
          className="fixed left-1/2 top-1/2 z-[70] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-border bg-card p-6 shadow-xl"
        >
          <Dialog.Title className="text-lg font-semibold">We&apos;ve updated our terms</Dialog.Title>
          <Dialog.Description className="mt-2 text-sm text-muted-foreground">
            Please read the updated{' '}
            <Link href="/terms" target="_blank" className="font-medium text-primary underline">
              Terms
            </Link>{' '}
            and{' '}
            <Link href="/privacy" target="_blank" className="font-medium text-primary underline">
              Privacy Policy
            </Link>
            . You need to accept them to keep using QwikApply.
          </Dialog.Description>
          <Button className="mt-5 w-full" onClick={() => accept.mutate()} loading={accept.isPending}>
            I agree
          </Button>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
