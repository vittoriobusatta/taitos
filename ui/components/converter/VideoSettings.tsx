import { plural, t } from "@lingui/core/macro";
import { useState } from "react";
import { Section, SegmentedControl } from "../../kit";
import { Advanced, Chip, Chips, Group, Hint, Label, NamePattern, Presets, Range, SwitchRow, TabPanel, Tabs } from "./ExportSettings";
import { COLLISION_LABEL, type Collision } from "./export";
import {
  AUDIO_OPTIONS,
  DEFINITION_CHIPS,
  FPS_OPTIONS,
  GIF_DEFINITION_CHIPS,
  GIF_FPS_OPTIONS,
  gifFps,
  gifHeight,
  isAnimated,
  VIDEO_QUALITY_CHIPS,
  previewVideoNames,
  videoFeatures,
  type AudioTrack,
  type VideoInfo,
  type VideoSettings as Settings,
} from "./video";

type Tab = "video" | "audio" | "file";

export interface VideoSettingsProps {
  settings: Settings;
  /** The videos of the group. */
  inputs: { path: string; size: number }[];
  /** What Rust read from them; empty until it has. */
  infos: VideoInfo[];
  onChange: (settings: Settings) => void;
}

/** The Vidéo, Son and Fichier tabs of video output. */
export function VideoSettings({ settings, inputs, infos, onChange }: VideoSettingsProps) {
  const features = videoFeatures(settings.choice);
  const tabs: { value: Tab; label: string }[] = [
    ...(features.definition ? [{ value: "video" as const, label: t({ message: "Vidéo", comment: "Settings tab" }) }] : []),
    ...(features.audio || features.normalize
      ? [{ value: "audio" as const, label: t({ message: "Son", comment: "Settings tab: the sound track" }) }]
      : []),
    { value: "file", label: t({ message: "Fichier", comment: "Settings tab: output file names and metadata" }) },
  ];
  const [wanted, setWanted] = useState<Tab>("video");
  const tab = tabs.some((item) => item.value === wanted) ? wanted : tabs[0].value;
  const set = (patch: Partial<Settings>) => onChange({ ...settings, ...patch });
  const definition = DEFINITION_CHIPS.find((chip) => chip.height === settings.maxHeight);
  const gif = isAnimated(settings.choice);
  const { quality, maxHeight } = settings;
  const height = gifHeight(settings);
  const fps = gifFps(settings);
  const summary = [
    features.quality ? t`qualité ${quality}` : "",
    gif
      ? t`${height}p · ${fps} images/s`
      : features.definition
      ? maxHeight === 0
        ? t`définition d’origine`
        : (definition?.label ?? `${maxHeight}p`)
      : "",
    features.audio && settings.audio !== "keep"
      ? settings.audio === "remove"
        ? t`sans son`
        : t`son plus léger`
      : "",
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <>
      {features.quality ? (
        <Presets chips={VIDEO_QUALITY_CHIPS} value={settings.quality} onChange={(quality) => set({ quality })} />
      ) : null}
      <Advanced summary={summary}>
      <Tabs
        label={t`Réglages des vidéos`}
        prefix="video"
        tabs={tabs}
        value={tab}
        onChange={setWanted}
        dotted={(value) =>
          (value === "video" &&
            (gif
              ? gifHeight(settings) !== 480 || gifFps(settings) !== 12
              : features.definition && (settings.maxHeight !== 0 || (features.fps && settings.fps !== 0)))) ||
          (value === "audio" && ((features.audio && settings.audio !== "keep") || settings.normalize))
        }
      />
      <TabPanel prefix="video" value={tab}>
        {tab === "video" ? (
          <PictureTab settings={settings} infos={infos} onChange={set} />
        ) : tab === "audio" ? (
          <SoundTab settings={settings} onChange={set} />
        ) : (
          <FileTab settings={settings} inputs={inputs} infos={infos} onChange={set} />
        )}
      </TabPanel>
      </Advanced>
    </>
  );
}

function PictureTab({
  settings,
  infos,
  onChange,
}: {
  settings: Settings;
  infos: VideoInfo[];
  onChange: (patch: Partial<Settings>) => void;
}) {
  const features = videoFeatures(settings.choice);
  if (isAnimated(settings.choice)) return <GifTab settings={settings} infos={infos} onChange={onChange} />;
  const limit = settings.maxHeight;
  const reduced = infos.filter((info) => limit > 0 && Math.min(info.width, info.height) > limit).length;
  const total = infos.length;

  let hint: string;
  if (!limit) hint = total > 1 ? t`Chaque vidéo garde sa définition.` : t`La vidéo garde sa définition.`;
  else if (total === 0) hint = t`Les vidéos plus grandes seront réduites.`;
  else if (total === 1) hint = reduced ? t`La vidéo sera réduite.` : t`La vidéo est déjà plus petite : elle garde sa taille.`;
  else if (reduced === 0) hint = t`Toutes les vidéos sont déjà plus petites : elles gardent leur taille.`;
  else {
    hint =
      plural(reduced, { one: `# vidéo sur ${total} sera réduite.`, other: `# vidéos sur ${total} seront réduites.` }) +
      (reduced < total ? " " + t`Les autres gardent leur taille.` : "");
  }

  return (
    <>
      {features.quality ? (
        <Group>
          <Label value={settings.quality}>{t`Qualité`}</Label>
          <Range label={t`Qualité`} min={20} max={100} value={settings.quality} onChange={(quality) => onChange({ quality })} />
        </Group>
      ) : null}
      <Group>
        <Label>{t`Définition`}</Label>
        <Chips>
          {DEFINITION_CHIPS.map((chip) => (
            <Chip
              key={chip.height}
              pressed={settings.maxHeight === chip.height}
              onClick={() => onChange({ maxHeight: chip.height })}
            >
              {chip.label}
            </Chip>
          ))}
        </Chips>
        <Hint>{hint}</Hint>
      </Group>
      {features.fps ? (
        <Section label={t`Images par seconde`}>
          <SegmentedControl
            aria-label={t`Images par seconde`}
            value={String(settings.fps) as (typeof FPS_OPTIONS)[number]["value"]}
            onValueChange={(fps) => onChange({ fps: Number(fps) })}
            options={[...FPS_OPTIONS]}
          />
        </Section>
      ) : null}
    </>
  );
}

/** A GIF only has a size and a rhythm: the smaller both are, the lighter it is. */
function GifTab({
  settings,
  infos,
  onChange,
}: {
  settings: Settings;
  infos: VideoInfo[];
  onChange: (patch: Partial<Settings>) => void;
}) {
  const height = gifHeight(settings);
  const fps = gifFps(settings);
  const name = settings.choice === "webp" ? "WebP" : "GIF";
  const long = infos.some((info) => info.duration > 15);
  return (
    <>
      <Group>
        <Label>{t`Taille`}</Label>
        <Chips>
          {GIF_DEFINITION_CHIPS.map((chip) => (
            <Chip
              key={chip.height}
              pressed={height === (chip.height || 480)}
              onClick={() => onChange({ maxHeight: chip.height })}
            >
              {chip.label}
            </Chip>
          ))}
        </Chips>
        <Hint>{t`Un ${name} plus petit pèse bien moins lourd, et se partage partout.`}</Hint>
      </Group>
      <Section label={t`Images par seconde`}>
        <SegmentedControl
          aria-label={t`Images par seconde`}
          value={String(fps === 12 ? 0 : fps) as (typeof GIF_FPS_OPTIONS)[number]["value"]}
          onValueChange={(value) => onChange({ fps: Number(value) })}
          options={[...GIF_FPS_OPTIONS]}
        />
        <Hint>
          {long
            ? t`Un ${name} est fait pour quelques secondes : coupe la vidéo depuis son aperçu pour l’alléger.`
            : t`12 images par seconde suffisent pour un mouvement fluide.`}
        </Hint>
      </Section>
    </>
  );
}

function SoundTab({ settings, onChange }: { settings: Settings; onChange: (patch: Partial<Settings>) => void }) {
  const features = videoFeatures(settings.choice);
  return (
    <>
      {features.audio ? (
        <Section label={t`Piste son`}>
          <SegmentedControl<AudioTrack>
            aria-label={t`Piste son`}
            value={settings.audio}
            onValueChange={(audio) => onChange({ audio })}
            options={AUDIO_OPTIONS}
          />
          <Hint>
            {settings.audio === "light"
              ? t`Le son passe à 96 kb/s. Sur un téléphone, personne ne fait la différence.`
              : settings.audio === "remove"
                ? t`La vidéo sera muette. Pratique pour un fond d’écran ou une boucle.`
                : t`Le son est gardé tel qu’on l’entend.`}
          </Hint>
        </Section>
      ) : null}
      {features.normalize && settings.audio !== "remove" ? (
        <SwitchRow
          label={t`Égaliser le volume`}
          description={t`Utile pour des vidéos filmées à des moments différents.`}
          checked={settings.normalize}
          onCheckedChange={(normalize) => onChange({ normalize })}
        />
      ) : null}
    </>
  );
}

function FileTab({
  settings,
  inputs,
  infos,
  onChange,
}: {
  settings: Settings;
  inputs: { path: string; size: number }[];
  infos: VideoInfo[];
  onChange: (patch: Partial<Settings>) => void;
}) {
  const names = previewVideoNames(inputs, settings, infos);
  return (
    <>
      <NamePattern
        pattern={settings.namePattern}
        onChange={(namePattern) => onChange({ namePattern })}
        names={names}
        more={inputs.length - names.length}
      />
      <SwitchRow
        label={t`Garder la date de tournage`}
        description={t`Les galeries photo rangent la vidéo au bon jour.`}
        checked={settings.keepDate}
        onCheckedChange={(keepDate) => onChange({ keepDate })}
      />
      <Section label={t`Si le fichier existe déjà`}>
        <SegmentedControl<Collision>
          aria-label={t`Si le fichier existe déjà`}
          value={settings.collision}
          onValueChange={(collision) => onChange({ collision })}
          options={(Object.keys(COLLISION_LABEL) as Collision[]).map((value) => ({
            value,
            label: COLLISION_LABEL[value],
          }))}
        />
      </Section>
    </>
  );
}
