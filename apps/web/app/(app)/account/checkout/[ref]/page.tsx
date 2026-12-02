import { Checkout } from '@/features/account/views';

export default async function Page({ params }: { params: Promise<{ ref: string }> }) {
  return <Checkout paymentRef={(await params).ref} />;
}
