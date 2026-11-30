import { plural, t } from "@lingui/core/macro";
import * as stylex from "@stylexjs/stylex";
import { useId, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { Icon, Section, SegmentedControl, Switch, TextField } from "../../kit";
import { color, font, motion, radius, shadow } from "../../kit/tokens.stylex";
import {
  COLLISION_LABEL,
  METADATA_LABEL,
  QUALITY_CHIPS,
  SIZE_CHIPS,
  featuresOf,
  isDefaultSize,
  nameToken,
  nameTokens,
  previewNames,
  reducedCount,
  scaleOf,
  type Collision,
  type ExportContext,
  type ExportFile,
  type ExportImage,
  type ImageFormat,
  type Metadata,
} from "./export";

type Tab = "image" | "size" | "file";

const MAX_SIDE = 20000;

export interface ExportSettingsProps {
  format: ImageFormat;
  context: ExportContext;
  /** Several images at once: the names and the collision rule apply. */
  batch: boolean;
  /** New settings for every image of the batch. */
  onImageChange: (image: ExportImage) => void;
  onFileChange: (file: ExportFile) => void;
}

/** The Image, Dimensions and File tabs of image output; they apply to the whole batch. */
export function ExportSettings({
  format,
  context,
  batch,
  onImageChange,
  onFileChange,
}: ExportSettingsProps) {
  const features = featuresOf(format);
  const tabs: { value: Tab; label: string }[] = [
    ...(features.quality ? [{ value: "image" as const, label: t({ message: "Image", comment: "Settings tab" }) }] : []),
    { value: "size", label: t({ message: "Dimensions", comment: "Settings tab" }) },
    { value: "file", label: t({ message: "Fichier", comment: "Settings tab: output file names and metadata" }) },
  ];
  const [wanted, setWanted] = useState<Tab>("image");
  const tab = tabs.some((item) => item.value === wanted) ? wanted : tabs[0].value;

  const image = context.image;
  const setImage = (patch: Partial<ExportImage>) => onImageChange({ ...image, ...patch });
  const lossless = features.lossless && image.lossless;
  const { quality, effort, maxSide } = image;
  const summary = [
    lossless ? t`sans perte` : features.quality ? t`qualité ${quality}` : "",
    features.effort ? t`effort ${effort}` : "",
    maxSide === 0 ? t`taille d’origine` : `${maxSide} px`,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <>
      {features.quality ? (
        <Presets
          chips={QUALITY_CHIPS}
          value={lossless ? null : image.quality}
          onChange={(quality) => setImage({ quality, lossless: false })}
        />
      ) : null}
      <Advanced summary={summary}>
      <Tabs
        label={t`Réglages d’export`}
        prefix="export"
        tabs={tabs}
        value={tab}
        onChange={setWanted}
        dotted={(value) => value === "size" && !isDefaultSize(image)}
      />

      <TabPanel prefix="export" value={tab}>
        {tab === "image" ? (
          <ImageTab format={format} image={image} onChange={setImage} />
        ) : tab === "size" ? (
          <SizeTab context={context} image={image} batch={batch} onChange={setImage} />
        ) : (
          <FileTab
            format={format}
            context={context}
            image={image}
            batch={batch}
            onImage={setImage}
            onFile={onFileChange}
          />
        )}
      </TabPanel>
      </Advanced>
    </>
  );
}

const PRESET_HINTS = () => [
  t`Fichiers les plus petits.`,
  t`Bon compromis entre taille et netteté.`,
  t`Presque aucune perte visible.`,
];

/** Three quality presets, like a segmented control; none is pressed when the quality was set by hand. */
export function Presets({
  chips,
  value,
  onChange,
}: {
  chips: readonly { label: string; quality: number }[];
  /** The current quality, or null when no preset can match (lossless). */
  value: number | null;
  onChange: (quality: number) => void;
}) {
  const index = chips.findIndex((chip) => chip.quality === value);
  return (
    <div {...stylex.props(styles.presets)}>
      <div role="group" aria-label={t`Qualité`} {...stylex.props(styles.presetTrack)}>
        {chips.map((chip) => {
          const pressed = chip.quality === value;
          return (
            <button
              key={chip.quality}
              type="button"
              aria-pressed={pressed}
              onClick={() => onChange(chip.quality)}
              {...stylex.props(styles.presetItem, pressed && styles.presetPressed)}
            >
              {chip.label}
            </button>
          );
        })}
      </div>
      <p {...stylex.props(styles.presetHint)}>{index >= 0 ? PRESET_HINTS()[index] : t`Réglage personnalisé`}</p>
    </div>
  );
}

/** Everything past the presets, folded by default; the summary says what is set. */
export function Advanced({ summary, children }: { summary?: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div {...stylex.props(styles.advanced)}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((current) => !current)}
        {...stylex.props(styles.advancedToggle)}
      >
        <span {...stylex.props(styles.chevron, open && styles.chevronOpen)}>
          <Icon name="chevronRight" size={14} />
        </span>
        <span {...stylex.props(styles.advancedLabel)}>{t`Options avancées`}</span>
        {summary ? <span {...stylex.props(styles.advancedSummary)}>{summary}</span> : null}
      </button>
      <div id={id} {...stylex.props(styles.advancedBody, !open && styles.advancedClosed)}>
        {open ? children : null}
      </div>
    </div>
  );
}

/** A row of tabs; arrows move between them. The panel is `${prefix}-panel-${value}`. */
export function Tabs<T extends string>({
  label,
  prefix,
  tabs,
  value,
  onChange,
  dotted,
}: {
  label: string;
  /** Prefix of the ids that tie each tab to its panel. */
  prefix: string;
  tabs: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  /** Tabs whose settings differ from the defaults get a dot. */
  dotted?: (value: T) => boolean;
}) {
  const focusTab = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    const index = tabs.findIndex((item) => item.value === value);
    const next = tabs[(index + (event.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length];
    onChange(next.value);
    event.currentTarget.querySelector<HTMLButtonElement>(`[data-tab="${next.value}"]`)?.focus();
    event.preventDefault();
  };
  return (
    <div role="tablist" aria-label={label} onKeyDown={focusTab} {...stylex.props(styles.tabs)}>
      {tabs.map((item) => (
        <button
          key={item.value}
          type="button"
          role="tab"
          id={`${prefix}-tab-${item.value}`}
          data-tab={item.value}
          aria-selected={value === item.value}
          aria-controls={`${prefix}-panel-${item.value}`}
          tabIndex={value === item.value ? 0 : -1}
          onClick={() => onChange(item.value)}
          {...stylex.props(styles.tab, value === item.value && styles.tabSelected)}
        >
          {item.label}
          {dotted?.(item.value) ? <span title={t`Modifié`} {...stylex.props(styles.dot)} /> : null}
        </button>
      ))}
    </div>
  );
}

export function TabPanel({ prefix, value, children }: { prefix: string; value: string; children: ReactNode }) {
  return (
    <div
      role="tabpanel"
      id={`${prefix}-panel-${value}`}
      aria-labelledby={`${prefix}-tab-${value}`}
      {...stylex.props(styles.panel)}
    >
      {children}
    </div>
  );
}

/** A label with its controls under it. */
export function Group({ children }: { children: ReactNode }) {
  return <div {...stylex.props(styles.group)}>{children}</div>;
}

export function Chips({ children }: { children: ReactNode }) {
  return <div {...stylex.props(styles.chips)}>{children}</div>;
}

export function Hint({ children }: { children: ReactNode }) {
  return <p {...stylex.props(styles.hint)}>{children}</p>;
}

/** A switch with its label and a line of explanation, without a card around it. */
export function SwitchRow({
  label,
  description,
  checked,
  onCheckedChange,
}: {
  label: string;
  description?: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <div {...stylex.props(styles.switchRow)}>
      <div {...stylex.props(styles.switchText)}>
        <span id={`${id}-label`} {...stylex.props(styles.switchLabel)}>
          {label}
        </span>
        {description ? (
          <span id={`${id}-desc`} {...stylex.props(styles.hint)}>
            {description}
          </span>
        ) : null}
      </div>
      <Switch
        checked={checked}
        onCheckedChange={onCheckedChange}
        aria-labelledby={`${id}-label`}
        aria-describedby={description ? `${id}-desc` : undefined}
      />
    </div>
  );
}

/** The name pattern of a batch, its tokens, and the first names it gives. */
export function NamePattern({
  pattern,
  onChange,
  names,
  more,
}: {
  pattern: string;
  onChange: (pattern: string) => void;
  /** The first output names, extension included. */
  names: string[];
  /** How many more files follow. */
  more: number;
}) {
  const addToken = (token: string) => onChange(pattern + (pattern && !pattern.endsWith("-") ? "-" : "") + token);
  return (
    <div {...stylex.props(styles.group)}>
      <TextField label={t`Nom des fichiers`} value={pattern} placeholder={nameToken()} mono onValueChange={onChange} />
      <div {...stylex.props(styles.chips)}>
        {nameTokens().map((token) => (
          <button key={token} type="button" onClick={() => addToken(token)} {...stylex.props(styles.token)}>
            {token}
          </button>
        ))}
      </div>
      {names.length ? (
        <div aria-label={t`Aperçu des noms`} {...stylex.props(styles.names)}>
          {names.map((name, index) => {
            const dot = name.lastIndexOf(".");
            return (
              <div key={index} {...stylex.props(styles.nameLine)}>
                <b {...stylex.props(styles.nameStem)}>{name.slice(0, dot)}</b>
                {name.slice(dot)}
              </div>
            );
          })}
          {more > 0 ? (
            <div>{plural(more, { one: "+ # autre", other: "+ # autres" })}</div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function Label({ children, value }: { children: ReactNode; value?: ReactNode }) {
  return (
    <div {...stylex.props(styles.label)}>
      <span>{children}</span>
      {value !== undefined ? <span {...stylex.props(styles.value)}>{value}</span> : null}
    </div>
  );
}

export function Range({
  label,
  value,
  min,
  max,
  disabled,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  disabled?: boolean;
  onChange: (value: number) => void;
}) {
  const fill = `${((value - min) / (max - min)) * 100}%`;
  return (
    <input
      type="range"
      aria-label={label}
      min={min}
      max={max}
      value={value}
      disabled={disabled}
      onChange={(event) => onChange(Number(event.currentTarget.value))}
      {...stylex.props(styles.range)}
      style={{ "--p": fill } as CSSProperties}
    />
  );
}

export function Chip({ pressed, onClick, children }: { pressed: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      {...stylex.props(styles.chip, pressed && styles.chipPressed)}
    >
      {children}
    </button>
  );
}

function ImageTab({
  format,
  image,
  onChange,
}: {
  format: ImageFormat;
  image: ExportImage;
  onChange: (patch: Partial<ExportImage>) => void;
}) {
  const features = featuresOf(format);
  const lossless = features.lossless && image.lossless;
  return (
    <>
      <div {...stylex.props(styles.group)}>
        <Label value={lossless ? "—" : image.quality}>{t`Qualité`}</Label>
        <Range
          label={t`Qualité`}
          min={1}
          max={100}
          value={image.quality}
          disabled={lossless}
          onChange={(quality) => onChange({ quality })}
        />
      </div>
      {features.effort ? (
        <div {...stylex.props(styles.group)}>
          <Label value={`${image.effort} / 6`}>{t`Effort d’encodage`}</Label>
          <Range label={t`Effort`} min={0} max={6} value={image.effort} onChange={(effort) => onChange({ effort })} />
          <div {...stylex.props(styles.scale)}>
            <span>{t`Rapide`}</span>
            <span>{t`Plus petit, plus lent`}</span>
          </div>
        </div>
      ) : null}
      {features.lossless ? (
        <div {...stylex.props(styles.ruled)}>
          <SwitchRow
            label={t`Sans perte`}
            description={t`Pixels identiques. Bien pour du texte net.`}
            checked={image.lossless}
            onCheckedChange={(next) => onChange({ lossless: next })}
          />
        </div>
      ) : null}
    </>
  );
}

function SizeTab({
  context,
  image,
  batch,
  onChange,
}: {
  context: ExportContext;
  image: ExportImage;
  batch: boolean;
  onChange: (patch: Partial<ExportImage>) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? (image.maxSide ? String(image.maxSide) : "");
  const images = context.images;

  let hint: string;
  if (!image.maxSide) hint = t`Les images gardent leur taille d’origine.`;
  else if (!batch) {
    const info = images[0];
    hint = !info?.width
      ? t`Ce fichier sera réduit s’il est plus grand.`
      : scaleOf(image, info.width, info.height) < 1
        ? t`Ce fichier sera réduit.`
        : t`Ce fichier est déjà plus petit.`;
  } else {
    const total = images.length;
    const reduced = reducedCount(image, images);
    const rest = total - reduced;
    hint =
      total === 0
        ? t`Les images plus grandes seront réduites.`
        : reduced === 0
          ? t`Toutes les images sont déjà plus petites : elles gardent leur taille.`
          : plural(reduced, {
              one: `# fichier sur ${total} sera réduit.`,
              other: `# fichiers sur ${total} seront réduits.`,
            }) + (rest ? " " + plural(rest, { one: "L’autre est déjà plus petit.", other: "Les # autres sont déjà plus petits." }) : "");
  }

  return (
    <>
      <div {...stylex.props(styles.group)}>
        <Label>{t`Côté le plus long`}</Label>
        <div {...stylex.props(styles.chips)}>
          {SIZE_CHIPS.map((chip) => (
            <Chip
              key={chip.side}
              pressed={image.maxSide === chip.side}
              onClick={() => {
                setDraft(null);
                onChange({ maxSide: chip.side });
              }}
            >
              {chip.label}
              {chip.side ? (
                <small {...stylex.props(styles.chipNote, image.maxSide === chip.side && styles.chipNotePressed)}>
                  {chip.side}
                </small>
              ) : null}
            </Chip>
          ))}
        </div>
      </div>
      <TextField
        label={t`Taille précise`}
        value={shown}
        placeholder={t({ message: "Original", comment: "Image size: the one it already has" })}
        inputMode="numeric"
        mono
        suffix="px"
        onValueChange={(text) => {
          const digits = text.replace(/\D/g, "").slice(0, 5);
          setDraft(digits);
          onChange({ maxSide: Math.min(MAX_SIDE, Number(digits) || 0) });
        }}
      />
      <p {...stylex.props(styles.hint)}>{hint}</p>
    </>
  );
}

function FileTab({
  format,
  context,
  image,
  batch,
  onImage,
  onFile,
}: {
  format: ImageFormat;
  context: ExportContext;
  image: ExportImage;
  batch: boolean;
  onImage: (patch: Partial<ExportImage>) => void;
  onFile: (file: ExportFile) => void;
}) {
  const pattern = context.file.namePattern;
  const names = previewNames(format, context);
  const more = context.images.length - names.length;
  return (
    <>
      {batch ? (
        <>
          <NamePattern
            pattern={pattern}
            onChange={(namePattern) => onFile({ ...context.file, namePattern })}
            names={names}
            more={more}
          />
          <Section label={t`Si le fichier existe déjà`}>
            <SegmentedControl<Collision>
              aria-label={t`Si le fichier existe déjà`}
              value={context.file.collision}
              onValueChange={(collision) => onFile({ ...context.file, collision })}
              options={(Object.keys(COLLISION_LABEL) as Collision[]).map((value) => ({
                value,
                label: COLLISION_LABEL[value],
              }))}
            />
          </Section>
        </>
      ) : null}
      <Section label={t`Métadonnées`}>
        <select
          aria-label={t`Métadonnées`}
          value={image.metadata}
          onChange={(event) => onImage({ metadata: event.currentTarget.value as Metadata })}
          {...stylex.props(styles.select)}
        >
          {(Object.keys(METADATA_LABEL) as Metadata[]).map((value) => (
            <option key={value} value={value}>
              {METADATA_LABEL[value]}
            </option>
          ))}
        </select>
      </Section>
    </>
  );
}

const thumb = {
  width: 16,
  height: 16,
  borderRadius: radius.full,
  backgroundColor: "#ffffff",
  boxShadow: `${shadow.knob}, 0 0 0 1px rgba(0, 0, 0, 0.08)`,
};

const track = {
  height: 4,
  borderRadius: 4,
  backgroundImage: `linear-gradient(to right, ${color.inverse} var(--p), ${color.bgTrack} var(--p))`,
};

const styles = stylex.create({
  tabs: {
    display: "flex",
    gap: 16,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: color.border,
  },
  tab: {
    position: "relative",
    margin: 0,
    paddingTop: 0,
    paddingInline: 0,
    paddingBottom: 9,
    borderWidth: 0,
    backgroundColor: "transparent",
    color: { default: color.textSecondary, ":hover": color.text },
    font: "inherit",
    cursor: "pointer",
    "::after": {
      content: '""',
      position: "absolute",
      left: 0,
      right: 0,
      bottom: -1,
      height: 2,
      borderRadius: 2,
      backgroundColor: "transparent",
    },
  },
  tabSelected: {
    color: { default: color.text, ":hover": color.text },
    fontWeight: 500,
    "::after": {
      content: '""',
      position: "absolute",
      left: 0,
      right: 0,
      bottom: -1,
      height: 2,
      borderRadius: 2,
      backgroundColor: color.inverse,
    },
  },
  dot: {
    display: "inline-block",
    width: 5,
    height: 5,
    marginLeft: 4,
    verticalAlign: 2,
    borderRadius: radius.full,
    backgroundColor: color.focus,
  },
  panel: { display: "flex", flexDirection: "column", gap: 16, minWidth: 0 },
  group: { display: "flex", flexDirection: "column", gap: 8, minWidth: 0 },
  /** A block set apart from the sliders above it by a rule, like the "Mode rapide" row. */
  ruled: {
    paddingTop: 16,
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: color.borderSubtle,
  },
  label: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    fontSize: 12,
    fontWeight: 500,
    color: color.textSecondary,
  },
  value: {
    fontFamily: font.mono,
    fontSize: 12.5,
    fontWeight: 400,
    color: color.text,
    fontVariantNumeric: "tabular-nums",
  },
  range: {
    appearance: "none",
    width: "100%",
    height: 18,
    margin: 0,
    backgroundColor: "transparent",
    cursor: { default: "pointer", ":disabled": "default" },
    opacity: { default: 1, ":disabled": 0.35 },
    "::-webkit-slider-runnable-track": track,
    "::-moz-range-track": track,
    "::-webkit-slider-thumb": { ...thumb, appearance: "none", marginTop: -6 },
    "::-moz-range-thumb": { ...thumb, borderWidth: 0 },
  },
  scale: {
    display: "flex",
    justifyContent: "space-between",
    marginTop: -2,
    fontSize: 11.5,
    color: color.textMuted,
  },
  chips: { display: "flex", flexWrap: "wrap", gap: 6 },
  chip: {
    margin: 0,
    paddingBlock: 4,
    paddingInline: 12,
    borderWidth: 0,
    borderRadius: radius.full,
    backgroundColor: { default: color.bg, ":hover": color.bgHover },
    boxShadow: `0 0 0 1px ${color.border}`,
    color: color.text,
    font: "inherit",
    fontSize: 12.5,
    cursor: "pointer",
    transitionProperty: "background-color, color",
    transitionDuration: motion.fast,
  },
  chipPressed: {
    backgroundColor: { default: color.inverse, ":hover": color.inverseHover },
    boxShadow: "none",
    color: color.onInverse,
  },
  chipNote: {
    marginLeft: 4,
    fontFamily: font.mono,
    fontSize: 11,
    color: color.textMuted,
  },
  chipNotePressed: { color: color.onInverseMuted },
  switchRow: {
    display: "flex",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 12,
  },
  switchText: { display: "flex", flexDirection: "column", gap: 2, minWidth: 0 },
  switchLabel: { color: color.text },
  hint: { margin: 0, fontSize: 12, color: color.textSecondary },
  token: {
    margin: 0,
    paddingBlock: 2,
    paddingInline: 6,
    borderWidth: 0,
    borderRadius: radius.xs,
    backgroundColor: { default: color.bgHover, ":hover": color.bgActive },
    color: color.text,
    fontFamily: font.mono,
    fontSize: 11.5,
    cursor: "pointer",
  },
  names: {
    display: "grid",
    gap: 4,
    paddingBlock: 8,
    paddingInline: 12,
    borderRadius: radius.md,
    backgroundColor: color.bgSubtle,
    color: color.textSecondary,
    fontFamily: font.mono,
    fontSize: 12,
  },
  nameLine: {
    overflow: "hidden",
    whiteSpace: "nowrap",
    textOverflow: "ellipsis",
  },
  nameStem: { fontWeight: 400, color: color.text },
  presets: { display: "flex", flexDirection: "column", gap: 6, marginTop: -4, minWidth: 0 },
  presetTrack: {
    display: "flex",
    gap: 2,
    padding: 2,
    borderRadius: radius.lg,
    backgroundColor: color.bgTrack,
  },
  presetItem: {
    flexGrow: 1,
    flexBasis: 0,
    height: 28,
    margin: 0,
    paddingInline: 8,
    borderWidth: 0,
    borderRadius: radius.md,
    backgroundColor: "transparent",
    color: { default: color.textSecondary, ":hover": color.text },
    font: "inherit",
    fontSize: 12,
    fontWeight: 500,
    whiteSpace: "nowrap",
    cursor: "pointer",
    transitionProperty: "background-color, box-shadow, color",
    transitionDuration: motion.fast,
  },
  presetPressed: {
    backgroundColor: color.bg,
    boxShadow: shadow.raised,
    color: { default: color.text, ":hover": color.text },
  },
  presetHint: { margin: 0, fontSize: 12, color: color.textMuted },
  advanced: {
    display: "flex",
    flexDirection: "column",
    gap: 16,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: color.borderSubtle,
    minWidth: 0,
  },
  advancedToggle: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    width: "100%",
    height: 24,
    margin: 0,
    padding: 0,
    borderWidth: 0,
    backgroundColor: "transparent",
    color: { default: color.text, ":hover": color.textSecondary },
    font: "inherit",
    textAlign: "left",
    cursor: "pointer",
    transitionProperty: "background-color",
    transitionDuration: motion.fast,
  },
  chevron: {
    display: "grid",
    flexShrink: 0,
    color: color.textSecondary,
    transitionProperty: "transform",
    transitionDuration: motion.fast,
  },
  chevronOpen: { transform: "rotate(90deg)" },
  advancedLabel: { flexShrink: 0, fontWeight: 500 },
  advancedSummary: {
    flexGrow: 1,
    minWidth: 0,
    overflow: "hidden",
    whiteSpace: "nowrap",
    textOverflow: "ellipsis",
    textAlign: "right",
    fontSize: 12,
    color: color.textMuted,
  },
  advancedBody: { display: "flex", flexDirection: "column", gap: 16, minWidth: 0 },
  advancedClosed: { display: "none" },
  select: {
    width: "100%",
    height: 32,
    paddingInline: 8,
    margin: 0,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: {
      default: color.borderStrong,
      ":hover": color.borderDashed,
      ":focus": color.focus,
    },
    borderRadius: radius.md,
    outline: "none",
    backgroundColor: color.bg,
    color: color.text,
    font: "inherit",
    fontSize: 12.5,
    cursor: "pointer",
  },
});
