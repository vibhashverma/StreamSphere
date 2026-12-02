import { SupportUser } from '@/features/support/views';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <SupportUser id={(await params).id} />;
}
