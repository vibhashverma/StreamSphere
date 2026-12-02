import { TitleEditor } from '@/features/admin/studio';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <TitleEditor id={(await params).id} />;
}
