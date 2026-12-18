import Image from 'next/image';
import { restaurantLogo } from '@/lib/domain';

export function RestaurantLogo({ src = restaurantLogo, className = '', alt = '' }: {
  src?: string; className?: string; alt?: string;
}) {
  return <Image src={src} alt={alt} width={500} height={247} className={'restaurant-logo ' + className} unoptimized />;
}
