import { redirect } from 'next/navigation';

/** Moved to the LinkedIn page. */
export default function OldLinkedInProfilePage() {
  redirect('/linkedin?tab=profile');
}
