import { JobDetail } from '@/features/media-ops/views';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <JobDetail id={(await params).id} />;
}
