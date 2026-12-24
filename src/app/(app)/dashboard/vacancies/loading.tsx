import { PageSkeleton } from "@/components/page-skeleton"

/** Switching Open/Closed/All must show loading, not the previous tab's vacancies settling into place. */
export default function VacanciesLoading() {
  return <PageSkeleton variant="table" />
}
