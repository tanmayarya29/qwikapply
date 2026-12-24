'use client';
import { PageHeader } from '@/components/ui/card';
import { CompaniesView } from '@/components/app/companies-view';

export default function CompaniesPage() {
  return (
    <>
      <PageHeader title="Companies" description="The companies we watch for you, and the roles they have open." />
      <CompaniesView />
    </>
  );
}
