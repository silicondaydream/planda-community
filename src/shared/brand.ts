import { createContext } from 'preact';
import { useContext } from 'preact/hooks';

/** Who the app is: everything the shell needs to look like it. */
export interface Brand {
  /** Its id. */
  id: string;
  name: string;
  /** The wordmark in two halves; the second gets the brand gradient. */
  wordmark: [string, string];
  /** Small square logo (the app icon). */
  logo: string;
  /** Bigger art for the launch splash. */
  mascot: string;
}

export const BrandContext = createContext<Brand | null>(null);

export function useBrand(): Brand {
  const brand = useContext(BrandContext);
  if (!brand) throw new Error('useBrand outside BrandContext');
  return brand;
}
