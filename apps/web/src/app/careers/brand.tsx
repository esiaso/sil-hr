'use client';

import { BrandMark, HospitalLogo } from '@/components/brand';
import { usePublicSettings } from '@/lib/session';

/** The careers header: the hospital's logo once uploaded, otherwise the PeopleTrack mark. */
export function CareersBrand() {
  const s = usePublicSettings().data;
  return (
    <>
      {s?.hospital_logo ? <HospitalLogo src={s.hospital_logo} name={s.organisation_name} height={30} /> : <BrandMark size={26} src={s?.product_logo} />}
      Careers
    </>
  );
}
