import {
  BookOpen, BriefcaseBusiness, Car, CircleEllipsis, Coins, Gift, HeartPulse, House, Landmark, PawPrint,
  Plane, Plug, Receipt, Repeat, Shirt, ShoppingCart, Sparkles, Ticket, Utensils, Baby, Dumbbell, Wrench,
  Fuel, type LucideIcon,
} from 'lucide-react';

export const CATEGORY_ICONS: Record<string, LucideIcon> = {
  briefcase: BriefcaseBusiness, sparkles: Sparkles, car: Car, coins: Coins, home: House, plug: Plug,
  cart: ShoppingCart, utensils: Utensils, heart: HeartPulse, book: BookOpen, landmark: Landmark,
  receipt: Receipt, repeat: Repeat, ticket: Ticket, shirt: Shirt, plane: Plane, gift: Gift,
  fuel: Fuel, paw: PawPrint, baby: Baby, gym: Dumbbell, tools: Wrench, dots: CircleEllipsis,
};

export function CategoryIcon({ name, size = 18 }: { name?: string; size?: number }) {
  const Icon = CATEGORY_ICONS[name ?? 'dots'] ?? CircleEllipsis;
  return <span className="cat-icon"><Icon size={size} strokeWidth={1.8} aria-hidden /></span>;
}
