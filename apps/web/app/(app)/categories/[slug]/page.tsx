import { Browse } from '@/features/catalog/views';

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  return <Browse category={(await params).slug} />;
}
