import {
  Award,
  BookOpen,
  Briefcase,
  Building2,
  Coins,
  Compass,
  GraduationCap,
  Landmark,
  Lightbulb,
  Sprout,
  UserCheck,
  Wrench,
} from 'lucide-react';
import type { OpportunityCategory } from '../domain/schemas';

export function CategoryIllustration({
  category,
}: {
  category: OpportunityCategory;
}) {
  switch (category) {
    case 'scholarship':
      return <GraduationCap className="h-5 w-5" aria-hidden="true" />;
    case 'government_scheme':
    case 'welfare':
      return <Landmark className="h-5 w-5" aria-hidden="true" />;
    case 'private_scholarship':
    case 'admission':
      return <Award className="h-5 w-5" aria-hidden="true" />;
    case 'job':
      return <Briefcase className="h-5 w-5" aria-hidden="true" />;
    case 'internship':
      return <UserCheck className="h-5 w-5" aria-hidden="true" />;
    case 'skill_development':
      return <Wrench className="h-5 w-5" aria-hidden="true" />;
    case 'business_grant':
    case 'grant':
      return <Building2 className="h-5 w-5" aria-hidden="true" />;
    case 'entrepreneurship':
    case 'funding':
      return <Lightbulb className="h-5 w-5" aria-hidden="true" />;
    case 'agricultural_scheme':
    case 'subsidy':
      return <Sprout className="h-5 w-5" aria-hidden="true" />;
    case 'financial_assistance':
    case 'pension':
      return <Coins className="h-5 w-5" aria-hidden="true" />;
    case 'training_programme':
      return <BookOpen className="h-5 w-5" aria-hidden="true" />;
    default:
      return <Compass className="h-5 w-5" aria-hidden="true" />;
  }
}
