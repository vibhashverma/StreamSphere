import { TitleDetail } from '@/features/catalog/views';

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  return <TitleDetail slug={(await params).slug} />;
}
