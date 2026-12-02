import { Player } from '@/features/player/Player';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <Player titleId={(await params).id} />;
}
