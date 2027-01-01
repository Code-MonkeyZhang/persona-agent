import { motion, useReducedMotion } from 'motion/react';
import { Check, Github } from 'lucide-react';
import Layout from '../components/Layout';
import DownloadSection, {
  AppleLogo,
  AndroidLogo,
} from '../components/DownloadSection';
import HeroStage from '../components/demo/HeroStage';
import EditorStage from '../components/demo/EditorStage';
import {
  CAP_MCPS,
  CAP_SKILLS,
  type CapItem,
} from '../components/demo/capsCatalog';
import MobileStage from '../components/demo/MobileStage';
import { useLocale, type I18nKey } from '../i18n';
import {
  useLatestReleases,
  detectPlatform,
  DESKTOP_RELEASES_URL,
  APP_STORE_URL,
  MOBILE_RELEASES_URL,
} from '../lib/releases';

/** One seamless horizontal marquee lane of catalog chips, pausing on hover. */
function CapLane({ items }: { items: CapItem[] }) {
  const { t } = useLocale();
  // Repeat the set enough times that both halves of the -50% loop stay wider than the lane.
  const chips = Array.from(
    { length: items.length >= 6 ? 4 : 6 },
    () => items
  ).flat();
  return (
    <div className="cap-lane">
      <div className="cap-track">
        {chips.map((item, index) => (
          <span
            key={`${item.nameKey}-${index}`}
            className="inline-flex shrink-0 items-center gap-2 rounded-full border border-paper-line bg-paper py-1.5 pl-1.5 pr-4 text-content font-semibold text-ink-soft"
          >
            <img src={item.logo} alt="" className="h-7 w-7 object-contain" />
            {t(item.nameKey)}
          </span>
        ))}
      </div>
    </div>
  );
}

function HeroPrimaryButton() {
  const { t } = useLocale();
  const releases = useLatestReleases();

  switch (detectPlatform()) {
    case 'win':
      return (
        <a
          href={releases.desktopAssets.win ?? DESKTOP_RELEASES_URL}
          className="btn-primary"
        >
          {t('hero.downloadWin')}
        </a>
      );
    case 'ios':
    case 'android':
      return (
        <a href="#download" className="btn-primary">
          {t('hero.allPlatforms')}
        </a>
      );
    case 'linux':
      return (
        <a
          href={releases.desktopAssets.linuxX64 ?? DESKTOP_RELEASES_URL}
          className="btn-primary"
        >
          {t('hero.downloadLinux')}
        </a>
      );
    default:
      return (
        <a
          href={releases.desktopAssets.macArm ?? DESKTOP_RELEASES_URL}
          className="btn-primary"
        >
          {t('hero.downloadMac')}
        </a>
      );
  }
}

/** Shared check list of the hero and editor sections, dark discs with white checks. */
function CheckList({ items }: { items: readonly I18nKey[] }) {
  const { t } = useLocale();
  return (
    <div className="mt-8 flex flex-col gap-3">
      {items.map((key) => (
        <div
          key={key}
          className="flex items-center gap-2.5 text-content font-medium text-ink-soft"
        >
          <span className="flex h-[19px] w-[19px] shrink-0 items-center justify-center rounded-full bg-ink text-paper">
            <Check size={10} strokeWidth={3.4} />
          </span>
          {t(key)}
        </div>
      ))}
    </div>
  );
}

function OpenSourceSection() {
  const { t } = useLocale();
  const reduce = useReducedMotion();
  const repos = [
    {
      href: 'https://github.com/Code-MonkeyZhang/persona-agent',
      path: 'Code-MonkeyZhang / persona-agent',
      titleKey: 'oss.c1t' as const,
      descKey: 'oss.c1d' as const,
    },
    {
      href: 'https://github.com/Code-MonkeyZhang/persona-agent-mobile',
      path: 'Code-MonkeyZhang / persona-agent-mobile',
      titleKey: 'oss.c2t' as const,
      descKey: 'oss.c2d' as const,
    },
    {
      href: 'https://github.com/Code-MonkeyZhang/persona-agent-marketplace',
      path: 'Code-MonkeyZhang / persona-agent-marketplace',
      titleKey: 'oss.c3t' as const,
      descKey: 'oss.c3d' as const,
    },
  ];
  return (
    <section className="bg-ink py-16 text-paper">
      <div className="container-wide">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {repos.map((repo) => (
            <motion.a
              key={repo.href}
              href={repo.href}
              target="_blank"
              rel="noreferrer"
              initial={reduce ? false : { opacity: 0, y: 12 }}
              whileInView={reduce ? undefined : { opacity: 1, y: 0 }}
              viewport={{ once: true, margin: '-60px' }}
              transition={{ duration: 0.4, ease: [0.23, 1, 0.32, 1] }}
              className="block rounded-2xl border border-paper/20 p-5 transition-colors duration-150 hover:border-paper/50"
            >
              <p className="font-mono text-caption text-paper/60">
                {repo.path}
              </p>
              <h3 className="mt-2 text-lead font-semibold text-paper">
                {t(repo.titleKey)}
              </h3>
              <p className="mt-2 text-content text-paper/75">
                {t(repo.descKey)}
              </p>
            </motion.a>
          ))}
        </div>
      </div>
    </section>
  );
}

export default function Home() {
  const { t } = useLocale();
  const reduce = useReducedMotion();
  const detectedPlatform = detectPlatform();
  const releases = useLatestReleases();

  return (
    <Layout>
      <section className="border-b border-paper-line">
        <div className="container-wide grid items-center gap-12 py-16 sm:py-20 lg:grid-cols-[0.92fr_1.08fr] lg:gap-14">
          <div>
            <motion.h1
              initial={reduce ? false : { opacity: 0, y: 12 }}
              animate={reduce ? undefined : { opacity: 1, y: 0 }}
              transition={{
                duration: 0.5,
                ease: [0.23, 1, 0.32, 1],
                delay: 0.05,
              }}
              className="max-w-xl whitespace-pre-line text-hero-title font-bold tracking-tight text-ink sm:text-hero-title-lg"
            >
              {t('hero.title')}
            </motion.h1>

            <motion.p
              initial={reduce ? false : { opacity: 0, y: 12 }}
              animate={reduce ? undefined : { opacity: 1, y: 0 }}
              transition={{
                duration: 0.5,
                ease: [0.23, 1, 0.32, 1],
                delay: 0.1,
              }}
              className="mt-6 max-w-md text-lead text-ink-soft sm:text-content-lg"
            >
              {t('hero.sub')}
            </motion.p>

            {detectedPlatform === 'mac' ||
            detectedPlatform === 'win' ||
            detectedPlatform === 'linux' ? (
              <motion.p
                initial={reduce ? false : { opacity: 0, y: 12 }}
                animate={reduce ? undefined : { opacity: 1, y: 0 }}
                transition={{
                  duration: 0.5,
                  ease: [0.23, 1, 0.32, 1],
                  delay: 0.12,
                }}
                className="mt-6 text-caption font-medium text-ink-faint"
              >
                {t('dl.detected')}
              </motion.p>
            ) : null}

            <motion.div
              initial={reduce ? false : { opacity: 0, y: 12 }}
              animate={reduce ? undefined : { opacity: 1, y: 0 }}
              transition={{
                duration: 0.5,
                ease: [0.23, 1, 0.32, 1],
                delay: 0.15,
              }}
              className="mt-3 flex flex-wrap items-center gap-3"
            >
              <HeroPrimaryButton />
              <a
                href="https://github.com/code-monkeyzhang/persona-agent"
                target="_blank"
                rel="noreferrer"
                className="btn-ghost"
              >
                <Github size={15} />
                {t('hero.github')}
              </a>
            </motion.div>

            <motion.div
              initial={reduce ? false : { opacity: 0, y: 12 }}
              animate={reduce ? undefined : { opacity: 1, y: 0 }}
              transition={{
                duration: 0.5,
                ease: [0.23, 1, 0.32, 1],
                delay: 0.2,
              }}
            >
              <CheckList
                items={['hero.free', 'hero.prop2', 'hero.prop3', 'hero.prop4']}
              />
            </motion.div>
          </div>

          <motion.div
            initial={reduce ? false : { opacity: 0, y: 24 }}
            animate={reduce ? undefined : { opacity: 1, y: 0 }}
            transition={{
              duration: 0.55,
              ease: [0.23, 1, 0.32, 1],
              delay: 0.25,
            }}
            className="min-w-0"
          >
            <HeroStage />
          </motion.div>
        </div>
      </section>

      <section
        id="capabilities"
        className="scroll-mt-16 border-t border-paper-line bg-paper-tint py-16"
      >
        <div className="container-wide">
          <div>
            <p className="mb-3 text-caption font-medium uppercase tracking-widest text-ink-faint">
              {t('cap.eyebrow')}
            </p>
            <h2 className="text-section-title font-semibold tracking-tight text-ink sm:text-title-display">
              {t('cap.title')}
            </h2>
            <p className="mt-4 text-lead text-ink-soft">{t('cap.sub')}</p>
          </div>
          <div className="mt-10 space-y-4">
            <CapLane items={CAP_MCPS} />
            <CapLane items={CAP_SKILLS} />
          </div>
        </div>
      </section>

      <section
        id="mobile"
        className="scroll-mt-16 border-t border-paper-line py-16"
      >
        <div className="container-wide">
          <div>
            <p className="mb-3 text-caption font-medium uppercase tracking-widest text-ink-faint">
              {t('tun.eyebrow')}
            </p>
            <h2 className="text-section-title font-semibold tracking-tight text-ink sm:text-title-display">
              {t('tun.title')}
            </h2>
            <p className="mt-4 text-lead text-ink-soft">{t('tun.sub')}</p>
          </div>
          <motion.div
            initial={reduce ? false : { opacity: 0, y: 12 }}
            whileInView={reduce ? undefined : { opacity: 1, y: 0 }}
            viewport={{ once: true, margin: '-60px' }}
            transition={{ duration: 0.4, ease: [0.23, 1, 0.32, 1] }}
            className="mt-6 flex flex-wrap justify-start gap-3"
          >
            <a
              href={APP_STORE_URL}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-2 rounded-full border border-paper-line bg-paper px-4 py-2 text-content font-semibold text-ink transition-transform duration-150 active:scale-[0.97]"
            >
              <AppleLogo />
              {t('tun.appStore')}
            </a>
            <a
              href={releases.androidApk ?? MOBILE_RELEASES_URL}
              className="inline-flex items-center gap-2 rounded-full border border-paper-line bg-paper px-4 py-2 text-content font-semibold text-ink transition-transform duration-150 active:scale-[0.97]"
            >
              <AndroidLogo />
              {t('tun.apk')}
            </a>
          </motion.div>
          <div className="mt-12">
            <MobileStage />
          </div>
        </div>
      </section>

      <section
        id="editor"
        className="scroll-mt-16 border-t border-paper-line bg-paper-tint py-16"
      >
        <div className="container-wide grid items-center gap-12 lg:grid-cols-[1fr_auto]">
          <div>
            <p className="mb-3 text-caption font-medium uppercase tracking-widest text-ink-faint">
              {t('ed.eyebrow')}
            </p>
            <h2 className="text-section-title font-semibold tracking-tight text-ink sm:text-title-display">
              {t('ed.title')}
            </h2>
            <p className="mt-4 max-w-md text-lead text-ink-soft">
              {t('ed.sub')}
            </p>
            <CheckList
              items={['ed.check1', 'ed.check2', 'ed.check3', 'ed.check4']}
            />
          </div>
          <EditorStage />
        </div>
      </section>

      <DownloadSection />
      <OpenSourceSection />
    </Layout>
  );
}
