import type { Metadata } from 'next';
import Link from 'next/link';
import DropStage from '../../src/components/DropStage.tsx';
import css from './drops.module.css';

export const metadata: Metadata = {
  title: 'Nuclei as liquid drops: an Ironward prototype',
  robots: { index: false },
};

export default function DropsPage() {
  return (
    <main className={css.page}>
      <header className={css.intro}>
        <Link href="/">Back to Ironward</Link>
        <h1>Nuclei as liquid drops</h1>
        <p>
          A prototype. Pull the drops with your hand, or push the ball along the energy hill. Let go,
          and see which way it rolls.
        </p>
        <ul className={css.key}>
          <li>
            <span className={css.proton} /> proton
          </li>
          <li>
            <span className={css.neutron} /> neutron
          </li>
          <li>
            <span className={css.push} /> pushed apart
          </li>
          <li>
            <span className={css.pull} /> pulled in
          </li>
        </ul>
      </header>

      <DropStage kind="fusion" />
      <DropStage kind="fission" />

      <p className={css.small}>
        A drop is a model of a nucleus, not a photograph. It keeps its volume as it changes shape, and
        a firmer outline means more binding energy per nucleon. The two scenes are not to the same
        scale, and the hills and the fission scene are schematic.
      </p>
    </main>
  );
}
