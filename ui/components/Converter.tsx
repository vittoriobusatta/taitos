import { Collapsible } from "@base-ui/react/collapsible";
import { plural, t } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";
import * as stylex from "@stylexjs/stylex";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { join } from "@tauri-apps/api/path";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open, save } from "@tauri-apps/plugin-dialog";
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Badge,
  Button,
  Callout,
  Kbd,
  FILE_KINDS,
  cx,
  Icon,
  IconButton,
  OptionList,
  Progress,
  Section,
  SegmentedControl,
  StatusIcon,
  SwitchCard,
  Table,
  TableBody,
  TableCell,
  TableHeadCell,
  TableHeader,
  TableRow,
  TextField,
  Tooltip,
  TooltipProvider,
  TypeTile,
  fileKindOf,
  type ColumnWidth,
  type FileKind,
  type OptionItem,
  type Status,
} from "../kit";
import { color, fileColor, font, motion, radius } from "../kit/tokens.stylex";
import { LOCALES, LOCALE_NAMES, chooseLocale, currentLocale, savedLocale, systemLocale, type Locale } from "../i18n";
import { errorMessage } from "../i18n/errors";
import {
  CHOICES,
  EXTENSIONS,
  FORMAT_LABEL,
  LEVELS,
  PRESETS,
  deltaLabel,
  dirOf,
  isInside,
  isVideo,
  joinPath,
  doneTitle,
  fileName,
  inputForFailure,
  isChoiceDisabled,
  isPdf,
  planOf,
  resolveChoice,
  scenarioOf,
  sizeLabel,
  type Choice,
  type Format,
  type Input,
  type Level,
  type PageAction,
  type Plan,
  type Preset,
  type Report,
  type Rotation,
  type Settings,
} from "./converter/model";
import { ExportSettings, Hint, SwitchRow } from "./converter/ExportSettings";
import {
  DEFAULT_FILE,
  DEFAULT_IMAGE,
  isImageFormat,
  type ExportContext,
  type ExportFile,
  type ExportImage,
  type ImageFormat,
  type ImageInfo,
} from "./converter/export";
import { ConvertMenu } from "./converter/ConvertMenu";
import { Preview, useRenderedPreview } from "./converter/Preview";
import { VideoPreview } from "./converter/VideoPreview";
import { VideoSettings as VideoSettingsTabs } from "./converter/VideoSettings";
import {
  DEFAULT_VIDEO,
  VIDEO_CHOICES,
  VIDEO_HINT,
  VIDEO_LABEL,
  clockLabel,
  definitionLabel,
  durationLabel,
  trimLabel,
  trimWithin,
  trimmedInfo,
  videoPlanOf,
  type Trim,
  type VideoChoice,
  type VideoInfo,
  type VideoPlan,
  type VideoSettings,
} from "./converter/video";

/** Shortcuts use ⌘ on Apple systems and Ctrl elsewhere. */
const APPLE = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.userAgent);
const MOD = APPLE ? "⌘" : "Ctrl+";

/** Shortcuts that edit text keep their usual meaning inside fields. */
function isEditable(target: EventTarget | null) {
  return target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
}

type Phase = "ready" | "running" | "done";
/** The two main groups of a selection: videos, and everything else (images, PDF, folders). */
type MainKey = "files" | "videos";
/** A file sent to another format than its group's makes a group of its own, one per format. */
type GroupKey = MainKey | `video:${VideoChoice}` | `image:${ImageFormat}`;
type ImageGroup = { key: `image:${ImageFormat}`; format: ImageFormat; inputs: Input[]; plan: Plan };
type VideoGroup = {
  key: `video:${VideoChoice}`;
  choice: VideoChoice;
  inputs: Input[];
  settings: VideoSettings;
  plan: VideoPlan;
};
const IMAGE_FORMATS: ImageFormat[] = ["webp", "jpg", "png"];

/** What a video group of its own starts with: the group's settings, a GIF its own size and rhythm. */
function ownVideoSettings(video: VideoSettings, choice: VideoChoice): VideoSettings {
  return choice === "gif" || choice === "webp" ? { ...video, choice, maxHeight: 0, fps: 0 } : { ...video, choice };
}

/** The input a path belongs to: itself, or the folder it was found in. */
const ownerOf = (inputs: Input[], path: string) =>
  inputs.find((input) => input.path === path || (input.directory && isInside(path, input.path)))?.path ?? path;

/** One finished image of a running batch, as Rust reports it. */
type FileProgress = {
  path: string;
  done: number;
  total: number;
  size: number | null;
  error: string | null;
  /** A video already compressed: its original was kept as it is. */
  kept?: boolean;
  /** The video written, in the waiting room. */
  output?: string | null;
};
type FileResult = { size: number | null; error: string | null; kept?: boolean; output?: string | null };
/** `stage`: when images and videos run together, the images go first. */
type BatchProgress = { done: number; total: number; files: Map<string, FileResult>; stage: MainKey };
const NO_RESULTS = new Map<string, FileResult>();
/** How far a video being encoded is, and since when, to tell how long is left. */
type Advance = { fraction: number; since: number; from: number };
const NO_ADVANCE = new Map<string, Advance>();
type VideoReport = Report & { cancelled: boolean };
/** What a finished run wrote: one report, and the places to look at. */
type Outcome = Report & { outputs: string[] };

function mergeReports(parts: Report[]): Outcome {
  const sizes = parts.flatMap((part) => (part.size ? [part.size] : []));
  return {
    output: parts[0].output,
    outputs: [...new Set(parts.map((part) => part.output))],
    converted: parts.reduce((sum, part) => sum + part.converted, 0),
    failures: parts.flatMap((part) => part.failures),
    size: sizes.length
      ? {
          before: sizes.reduce((sum, size) => sum + size.before, 0),
          after: sizes.reduce((sum, size) => sum + size.after, 0),
          targetReached: sizes.find((size) => size.targetReached !== null)?.targetReached ?? null,
        }
      : null,
  };
}

const sizeOf = (inputs: Input[]) => inputs.reduce((sum, input) => sum + input.size, 0);

export default function Converter() {
  // Every label is read again when the language changes.
  useLingui();
  const [inputs, setInputs] = useState<Input[]>([]);
  const [wanted, setWanted] = useState<Choice | null>(null);
  const [preset, setPreset] = useState<Preset>("balanced");
  const [lighten, setLighten] = useState(false);
  const [level, setLevel] = useState<Level>("balanced");
  const [target, setTarget] = useState("");
  const [pageAction, setPageAction] = useState<PageAction>("keep");
  const [selection, setSelection] = useState("");
  const [rotation, setRotation] = useState<Rotation>("0");
  const [rotationPages, setRotationPages] = useState("");
  const [pageCount, setPageCount] = useState<number | null>(null);
  const [override, setOverride] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>("ready");
  const [report, setReport] = useState<Outcome | null>(null);
  const [progress, setProgress] = useState<BatchProgress | null>(null);
  const [error, setError] = useState("");
  const [dragging, setDragging] = useState(false);
  const [exportImage, setExportImage] = useState<ExportImage>(DEFAULT_IMAGE);
  const [exportFile, setExportFile] = useState<ExportFile>(DEFAULT_FILE);
  const [images, setImages] = useState<ImageInfo[]>([]);
  const [previewPath, setPreviewPath] = useState<string | null>(null);
  /** The list as it was before "Tout effacer", kept a few seconds so it can be undone. */
  const [cleared, setCleared] = useState<{ inputs: Input[] } | null>(null);
  const [video, setVideo] = useState<VideoSettings>(DEFAULT_VIDEO);
  /**
   * Every core at once. Off by default: a calm run (a few images, one video at
   * a time on a few threads) is slower, but the computer stays cool and quiet.
   */
  const [fast, setFast] = useState(false);
  const eco = !fast;
  const [videoInfos, setVideoInfos] = useState<VideoInfo[]>([]);
  /** The part kept of some videos, by path. */
  const [trims, setTrims] = useState<Record<string, Trim>>({});
  /** Videos sent to another choice than their group's, by path. */
  const [videoOwn, setVideoOwn] = useState<Record<string, VideoChoice>>({});
  /** The settings of those groups of their own, by choice. */
  const [videoExtra, setVideoExtra] = useState<Partial<Record<VideoChoice, VideoSettings>>>({});
  /** Images sent to another format than their group's, by path. */
  const [imageOwn, setImageOwn] = useState<Record<string, ImageFormat>>({});
  /** The video open in its preview, in place of the list. */
  const [videoPreview, setVideoPreview] = useState<string | null>(null);
  /** False once Rust has looked for FFmpeg and not found it. */
  const [videoSupport, setVideoSupport] = useState(true);
  /** The group whose settings are open when images and videos are mixed. */
  const [group, setGroup] = useState<GroupKey>("files");
  /** Groups left aside in a mixed selection: their files stay in the list, untouched. */
  const [aside, setAside] = useState<Record<MainKey, boolean>>({ files: false, videos: false });
  /** The app's waiting room for the last run, until its files are put away. */
  const [staged, setStaged] = useState<string | null>(null);
  /** Where the last run's files went, once put away. */
  const [placed, setPlaced] = useState<{ folder: string; paths: string[] } | null>(null);
  const [placing, setPlacing] = useState(false);
  const [advance, setAdvance] = useState<Map<string, Advance>>(NO_ADVANCE);
  const [stopping, setStopping] = useState(false);
  /** What a stopped run leaves behind, said once under the settings. */
  const [stopped, setStopped] = useState("");

  // Videos have their own choices and settings; everything else keeps the scenarios it had.
  const videoInputs = useMemo(() => inputs.filter(isVideo), [inputs]);
  const fileInputs = useMemo(() => inputs.filter((input) => !isVideo(input)), [inputs]);
  const mixed = videoInputs.length > 0 && fileInputs.length > 0;

  const exportCtx: ExportContext = { image: exportImage, file: exportFile, images, eco };
  const scenario = scenarioOf(fileInputs);
  const choice = resolveChoice(wanted, fileInputs);
  const settings: Settings = {
    choice,
    preset,
    lighten,
    level,
    target,
    pageAction,
    selection,
    rotation,
    rotationPages,
    pageCount,
    exportCtx,
  };
  // The Image, Dimensions and File tabs, and the preview, cover image output only.
  const groupPlan = planOf(fileInputs, settings);
  const imageFormat =
    (groupPlan.kind === "batch" || groupPlan.kind === "single") && isImageFormat(groupPlan.format)
      ? groupPlan.format
      : null;

  // A file sent to another format than its group's leaves it for a group of its own.
  const ownImage = (path: string): ImageFormat | null => {
    const format = imageOwn[path];
    return imageFormat && format && format !== imageFormat ? format : null;
  };
  const ownVideo = (path: string): VideoChoice | null => {
    const own = videoOwn[path];
    return own && own !== video.choice ? own : null;
  };
  const groupFiles = fileInputs.filter((input) => input.directory || !ownImage(input.path));
  const groupVideos = videoInputs.filter((input) => !ownVideo(input.path));
  const plan = groupFiles.length === fileInputs.length ? groupPlan : planOf(groupFiles, settings);
  // A trimmed video counts as its kept part: estimates, times and the never-heavier rule follow.
  const keptInfos = useMemo(() => videoInfos.map((info) => trimmedInfo(info, trims[info.path])), [videoInfos, trims]);
  const videoPlan = videoPlanOf(groupVideos, video, keptInfos, eco, videoSupport);

  const imageGroups: ImageGroup[] = IMAGE_FORMATS.filter((format) => format !== imageFormat).flatMap((format) => {
    const own = fileInputs.filter((input) => !input.directory && ownImage(input.path) === format);
    if (own.length === 0) return [];
    return [{ key: `image:${format}` as const, format, inputs: own, plan: planOf(own, { ...settings, choice: format }) }];
  });
  const videoGroups: VideoGroup[] = VIDEO_CHOICES.filter((choice) => choice !== video.choice).flatMap((choice) => {
    const own = videoInputs.filter((input) => ownVideo(input.path) === choice);
    if (own.length === 0) return [];
    const groupSettings = videoExtra[choice] ?? ownVideoSettings(video, choice);
    return [
      {
        key: `video:${choice}` as const,
        choice,
        inputs: own,
        settings: groupSettings,
        plan: videoPlanOf(own, groupSettings, keptInfos, eco, videoSupport),
      },
    ];
  });
  const extraGroups = imageGroups.length + videoGroups.length > 0;
  /** Several groups: the list shows their headers, the panel one card each. */
  const grouped = mixed || extraGroups;

  const filesOn = groupFiles.length > 0 && !(mixed && aside.files);
  const videosOn = groupVideos.length > 0 && !(mixed && aside.videos);
  /** Some videos are converted, in their group or in one of their own. */
  const anyVideos = videosOn || videoGroups.length > 0;
  const groupKeys: GroupKey[] = [
    ...(groupFiles.length > 0 ? (["files"] as const) : []),
    ...imageGroups.map((item) => item.key),
    ...(groupVideos.length > 0 ? (["videos"] as const) : []),
    ...videoGroups.map((item) => item.key),
  ];
  const openGroup: GroupKey = groupKeys.includes(group) ? group : (groupKeys[0] ?? "files");
  // Opening a group folds the other one: show the settings from the top again.
  const settingsPane = useRef<HTMLDivElement>(null);
  useEffect(() => {
    settingsPane.current?.scrollTo({ top: 0 });
  }, [openGroup]);

  const videoPreviewing =
    videoPreview && phase !== "running" && videoInfos.some((info) => info.path === videoPreview) ? videoPreview : null;
  const previewing =
    imageFormat && previewPath && images.some((info) => info.path === previewPath) ? previewPath : null;
  /** The image open in its preview may have a format of its own. */
  const previewFormat = previewing ? (ownImage(ownerOf(fileInputs, previewing)) ?? imageFormat) : imageFormat;
  const renderedPreview = useRenderedPreview(previewing, previewFormat, exportCtx);
  const previewVideoPlan =
    (videoPreviewing && videoGroups.find((item) => item.choice === ownVideo(videoPreviewing))?.plan) || videoPlan;
  const exportPreviewSize = plan.kind === "single" && !extraGroups ? renderedPreview.current : null;
  const output = override ?? plan.defaultOutput;
  const running = phase === "running";
  const groupsReady =
    imageGroups.every((item) => !item.plan.problem) && videoGroups.every((item) => !item.plan.problem);
  const canRun =
    phase === "ready" &&
    (filesOn || videosOn || extraGroups) &&
    !(filesOn && plan.problem) &&
    !(videosOn && videoPlan.problem) &&
    groupsReady;

  // The page count labels the PDF row and the export button.
  const singlePdf = scenario === "single-pdf" ? fileInputs[0].path : null;
  useEffect(() => {
    setPageCount(null);
    if (!singlePdf) return;
    let disposed = false;
    invoke<number>("pdf_page_count", { path: singlePdf })
      .then((count) => !disposed && setPageCount(count))
      .catch(() => {
        // The count is only informative; the conversion reports real errors.
      });
    return () => {
      disposed = true;
    };
  }, [singlePdf]);

  // Sizes and dimensions of every image, folders opened, for estimates, names and the preview.
  const inputsKey = fileInputs.map((input) => input.path).join("\n");
  useEffect(() => {
    if (!inputsKey) {
      setImages([]);
      return;
    }
    let disposed = false;
    invoke<ImageInfo[]>("image_info", { paths: inputsKey.split("\n") })
      .then((value) => !disposed && setImages(value))
      .catch(() => {
        // Estimates fall back to the input sizes.
      });
    return () => {
      disposed = true;
    };
  }, [inputsKey]);

  // Length and size of every video, for the rows, the estimates and the time the batch takes.
  const videosKey = videoInputs.map((input) => input.path).join("\n");
  useEffect(() => {
    if (!videosKey) {
      setVideoInfos([]);
      return;
    }
    let disposed = false;
    invoke<VideoInfo[]>("video_info", { paths: videosKey.split("\n") })
      .then((value) => !disposed && setVideoInfos(value))
      .catch(() => {
        // Without them the rows show no estimate; the conversion still runs.
      });
    return () => {
      disposed = true;
    };
  }, [videosKey]);

  // Videos are read by FFmpeg: say so at once when it is missing, not after a failed run.
  const hasVideos = videoInputs.length > 0;
  useEffect(() => {
    if (!hasVideos) return;
    let disposed = false;
    invoke<boolean>("video_support")
      .then((value) => !disposed && setVideoSupport(value))
      .catch(() => {
        // The conversion reports it on each row.
      });
    return () => {
      disposed = true;
    };
  }, [hasVideos]);

  /** A file opens itself; a folder opens its first image. */
  function openPreview(input: Input) {
    const first = images.find((info) => info.path === input.path || isInside(info.path, input.path));
    if (!first) return;
    setPreviewPath(first.path);
    // The preview follows the image settings: show them.
    const own = ownImage(input.path);
    setGroup(own ? `image:${own}` : "files");
  }

  /** A video opens in its preview, and its group's settings beside it. */
  function openVideo(path: string) {
    setVideoPreview(path);
    const own = ownVideo(path);
    setGroup(own ? `video:${own}` : "videos");
  }

  /** What every new start forgets about the last run. */
  function resetRun() {
    setOverride(null);
    // A run never put away stays in the app's cache, cleared after a week.
    setStaged(null);
    setPlaced(null);
    setReport(null);
    setProgress(null);
    setAdvance(NO_ADVANCE);
    setStopped("");
    setError("");
    setPhase("ready");
  }

  function startOver() {
    resetRun();
    setPreviewPath(null);
    setVideoPreview(null);
    setTrims({});
    setVideoOwn({});
    setVideoExtra({});
    setImageOwn({});
    setInputs([]);
    setWanted(null);
    setAside({ files: false, videos: false });
    setSelection("");
    setRotation("0");
    setRotationPages("");
    setTarget("");
  }

  /** Empties the list in one go; the toast offers to bring it back. */
  function clearAll() {
    if (inputs.length === 0 || phaseRef.current === "running") return;
    setCleared({ inputs });
    resetRun();
    setInputs([]);
    setPreviewPath(null);
    setVideoPreview(null);
  }

  function undoClear() {
    if (!cleared) return;
    setInputs(cleared.inputs);
    setCleared(null);
  }

  // The undo stays offered for a few seconds.
  useEffect(() => {
    if (!cleared) return;
    const timer = window.setTimeout(() => setCleared(null), 6000);
    return () => window.clearTimeout(timer);
  }, [cleared]);

  const phaseRef = useRef(phase);
  phaseRef.current = phase;

  async function addPaths(paths: string[]) {
    try {
      const described = await invoke<Input[]>("describe_inputs", { paths });
      const valid = described.filter(
        (input) => input.directory || EXTENSIONS.includes(fileName(input.path).split(".").at(-1)?.toLowerCase() ?? ""),
      );
      if (valid.length === 0) {
        setError(t`Choisis une image, un PDF, une vidéo ou un dossier.`);
        return;
      }
      // After a finished conversion, a new drop starts a new conversion.
      const fresh = phaseRef.current === "done";
      setCleared(null);
      setInputs((current) => [
        ...new Map([...(fresh ? [] : current), ...valid].map((input) => [input.path, input])).values(),
      ]);
      resetRun();
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }

  async function pickInputs(directory: boolean) {
    try {
      const selected = await open({
        title: directory ? t`Choisir un dossier` : t`Choisir des fichiers`,
        multiple: !directory,
        directory,
        ...(directory ? {} : { filters: [{ name: t`Images, PDF et vidéos`, extensions: EXTENSIONS }] }),
      });
      if (selected) await addPaths(Array.isArray(selected) ? selected : [selected]);
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }

  function remove(path: string) {
    setInputs((current) => current.filter((input) => input.path !== path));
    setOverride(null);
    setError("");
  }

  /** Moves a file among the files: the videos keep their place in the list. */
  function move(path: string, direction: -1 | 1) {
    setInputs((current) => {
      const files = current.filter((input) => !isVideo(input));
      const index = files.findIndex((input) => input.path === path);
      const other = files[index + direction];
      if (index < 0 || !other) return current;
      const next = [...current];
      const from = next.indexOf(files[index]);
      const to = next.indexOf(other);
      [next[from], next[to]] = [next[to], next[from]];
      return next;
    });
    setOverride(null);
  }

  function choose(next: Choice) {
    setWanted(next);
    setImageOwn((current) => Object.fromEntries(Object.entries(current).filter(([, format]) => format !== next)));
    setOverride(null);
    setError("");
  }

  function changePageAction(next: PageAction) {
    setPageAction(next);
    setOverride(null);
  }

  /** Set by "Arrêter": the videos that have not started are not started. */
  const stopRef = useRef(false);

  async function run() {
    if (!canRun) return;
    setPhase("running");
    setError("");
    setStopped("");
    setStopping(false);
    setAdvance(NO_ADVANCE);
    const imageRuns = [...(filesOn ? [plan] : []), ...imageGroups.map((item) => item.plan)];
    const videoRuns = [...(videosOn ? [{ inputs: groupVideos, plan: videoPlan }] : []), ...videoGroups];
    setProgress({ done: 0, total: 0, files: new Map(), stage: imageRuns.length > 0 ? "files" : "videos" });
    stopRef.current = false;
    // Files are written in the app's own cache first; the user says where
    // they go once they are done.
    let staging: string;
    try {
      staging = await invoke<string>("staging_folder");
    } catch (cause) {
      setError(errorMessage(cause));
      setProgress(null);
      setPhase("ready");
      return;
    }
    setStaged(staging);
    setPlaced(null);
    // Each file is reported as soon as it is written, so its row and the
    // progress bar move without waiting for the whole batch.
    // Each group is its own run in Rust: `base` counts what the runs before it did.
    const base = { done: 0, total: 0 };
    const stopFiles = await listen<FileProgress>("conversion-progress", ({ payload }) => {
      setProgress((current) => {
        const files = new Map(current?.files);
        files.set(payload.path, {
          size: payload.size,
          error: payload.error ? errorMessage(payload.error) : null,
          kept: payload.kept ?? false,
          output: payload.output ?? null,
        });
        return {
          stage: current?.stage ?? "files",
          done: Math.max(current?.done ?? 0, base.done + payload.done),
          total: base.total || base.done + payload.total,
          files,
        };
      });
    });
    // A video takes minutes: its row shows how far it is.
    const stopVideos = await listen<{ path: string; fraction: number }>("video-progress", ({ payload }) => {
      setAdvance((current) => {
        const seen = current.get(payload.path);
        return new Map(current).set(payload.path, {
          fraction: payload.fraction,
          since: seen?.since ?? Date.now(),
          from: seen?.from ?? payload.fraction,
        });
      });
    });
    try {
      const parts: Report[] = [];
      let cancelled = false;
      // The images first: they take seconds, and can be used while the videos encode.
      for (const each of imageRuns) {
        const target =
          each.kind === "batch"
            ? staging
            : await join(staging, fileName((each === plan ? output : each.defaultOutput) ?? each.displayOutput));
        const result = await invoke<Report>("run_conversion", { request: each.request(target) });
        parts.push(result);
        base.done += result.converted + result.failures.length;
      }
      if (videoRuns.length > 0 && stopRef.current) cancelled = true;
      else if (videoRuns.length > 0) {
        const count = videoRuns.reduce((sum, item) => sum + item.inputs.length, 0);
        base.done = 0;
        base.total = count;
        setProgress((current) => ({
          files: current?.files ?? new Map(),
          done: 0,
          total: count,
          stage: "videos",
        }));
        for (const item of videoRuns) {
          const kept = item.inputs.flatMap((input) => {
            const info = videoInfos.find((each) => each.path === input.path);
            const trim = info ? trimWithin(trims[input.path], info.duration) : null;
            return trim ? [[input.path, trim.start, trim.end]] : [];
          });
          const result = await invoke<VideoReport>("convert_videos", {
            request: { ...item.plan.request(staging), trims: kept },
          });
          // A cut video is compared with the part kept, not the whole: 8 s out of 30 are not a gain.
          const cut = item.inputs.reduce((sum, input) => {
            const info = videoInfos.find((each) => each.path === input.path);
            if (!info || result.failures.some(([path]) => path === input.path)) return sum;
            return sum + info.size - trimmedInfo(info, trims[input.path]).size;
          }, 0);
          if (result.size && cut > 0) result.size = { ...result.size, before: Math.max(0, result.size.before - cut) };
          parts.push(result);
          base.done += item.inputs.length;
          if (result.cancelled || stopRef.current) {
            cancelled = true;
            break;
          }
        }
      }
      // Stopped after some files: they can still be put away like a full run.
      const written = parts.reduce((sum, part) => sum + part.converted, 0);
      if (cancelled && written === 0) {
        void invoke("discard_staged", { staging }).catch(() => {});
        setStaged(null);
        setStopped(t`Aucun fichier n’a été écrit.`);
        setProgress(null);
        setAdvance(NO_ADVANCE);
        setPhase("ready");
        return;
      }
      setReport(mergeReports(parts));
      setPhase("done");
    } catch (cause) {
      void invoke("discard_staged", { staging }).catch(() => {});
      setStaged(null);
      setError(errorMessage(cause));
      setProgress(null);
      setAdvance(NO_ADVANCE);
      setPhase("ready");
    } finally {
      stopFiles();
      stopVideos();
      setStopping(false);
    }
  }

  /** Stops the videos; the image being written (a matter of seconds) is finished first. */
  function stop() {
    stopRef.current = true;
    setStopping(true);
    void invoke("cancel_conversion").catch(() => {
      // Nothing was running any more.
    });
  }

  /** The folder of the first original; a dropped folder is its own. */
  const sideFolder = inputs[0] ? (inputs[0].directory ? inputs[0].path : dirOf(inputs[0].path)) : "";
  const oneFolder = inputs.every((input) => (input.directory ? input.path : dirOf(input.path)) === sideFolder);
  /** One file out (a PDF, one image): it is saved under a name, not put in a folder. */
  const oneFile =
    report?.converted === 1 && filesOn && !anyVideos && !extraGroups && plan.kind !== "batch" && !plan.folderOutput;

  /** Puts the run's files next to the originals, or where the user picks. */
  async function place(where: "side" | "pick") {
    if (!staged || placing || !report) return;
    setError("");
    try {
      let folder = sideFolder;
      let renameTo: string | null = null;
      if (where === "pick" && oneFile) {
        const path = await save({
          title: t`Enregistrer le résultat`,
          defaultPath: joinPath(sideFolder, fileName(report.output)),
          filters: [{ name: FORMAT_LABEL[plan.format], extensions: [plan.format] }],
        });
        if (!path) return;
        renameTo = path;
        folder = dirOf(path);
      } else if (where === "pick") {
        const picked = await open({ title: t`Choisir où ranger les fichiers`, directory: true, defaultPath: sideFolder });
        if (typeof picked !== "string") return;
        folder = picked;
      }
      setPlacing(true);
      const paths = await invoke<string[]>("place_outputs", { staging: staged, folder, renameTo });
      setPlaced({ folder, paths });
      setStaged(null);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setPlacing(false);
    }
  }

  function discardAndStartOver() {
    if (staged) void invoke("discard_staged", { staging: staged }).catch(() => {});
    setStaged(null);
    startOver();
  }

  async function reveal(path: string) {
    try {
      await invoke("reveal_in_folder", { path });
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }

  // Drag and drop from the file manager, and the two keyboard shortcuts. Handlers
  // live in a ref so the listeners are registered once.
  const handlers = useRef({ addPaths, pickInputs, run, running, clearAll, undoClear, cleared });
  handlers.current = { addPaths, pickInputs, run, running, clearAll, undoClear, cleared };

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    getCurrentWebview()
      .onDragDropEvent(({ payload }) => {
        if (handlers.current.running) return;
        if (payload.type === "enter" || payload.type === "over") {
          setDragging(true);
        } else {
          setDragging(false);
          if (payload.type === "drop") void handlers.current.addPaths(payload.paths);
        }
      })
      .then((stop) => (disposed ? stop() : (unlisten = stop)))
      .catch(() => {
        // The file pickers still work without drag and drop.
      });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(APPLE ? event.metaKey : event.ctrlKey) || handlers.current.running) return;
      if (event.key.toLowerCase() === "o") {
        event.preventDefault();
        void handlers.current.pickInputs(false);
      } else if (event.key === "Enter") {
        event.preventDefault();
        void handlers.current.run();
      } else if (event.key === "Backspace" && !isEditable(event.target)) {
        event.preventDefault();
        handlers.current.clearAll();
      } else if (event.key.toLowerCase() === "z" && !event.shiftKey && handlers.current.cleared && !isEditable(event.target)) {
        event.preventDefault();
        handlers.current.undoClear();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const failures = useMemo(() => {
    const byInput = new Map<string, string[]>();
    for (const [path, reason] of report?.failures ?? []) {
      const owner = inputForFailure(inputs, path)?.path ?? path;
      byInput.set(owner, [...(byInput.get(owner) ?? []), errorMessage(reason)]);
    }
    return byInput;
  }, [report, inputs]);

  // ---- what the footer says

  const fileAfter = filesOn ? (exportPreviewSize?.estimatedBytes ?? plan.estimate) : 0;
  const videoAfter = videosOn ? videoPlan.estimate : 0;
  const groupsAfter = [...imageGroups, ...videoGroups].reduce<number | null>(
    (sum, item) => (sum === null || item.plan.estimate === null ? null : sum + item.plan.estimate),
    0,
  );
  const before =
    (filesOn ? sizeOf(groupFiles) : 0) +
    (videosOn ? sizeOf(groupVideos) : 0) +
    [...imageGroups, ...videoGroups].reduce((sum, item) => sum + sizeOf(item.inputs), 0);
  const after =
    fileAfter === null || videoAfter === null || groupsAfter === null ? null : fileAfter + videoAfter + groupsAfter;
  const exact = !anyVideos && !extraGroups && Boolean(exportPreviewSize?.exact);
  /** The videos this run encodes, in their group or in one of their own. */
  const runVideos = [...(videosOn ? groupVideos : []), ...videoGroups.flatMap((item) => item.inputs)];
  const runFiles = filesOn || imageGroups.length > 0;
  const videoSeconds = [...(videosOn ? [videoPlan] : []), ...videoGroups.map((item) => item.plan)].reduce<
    number | null
  >((sum, each) => (sum === null || each.seconds === null ? null : sum + each.seconds), 0);

  /** 0–100 for the whole run, or null while its length is unknown. */
  let overall: number | null = null;
  if (running && progress) {
    const stage = progress.total > 0 ? progress.done / progress.total : null;
    const videoShare = runVideos.length
      ? runVideos.reduce(
          (sum, input) => sum + (progress.files.has(input.path) ? 1 : (advance.get(input.path)?.fraction ?? 0)),
          0,
        ) / runVideos.length
      : 0;
    if (runVideos.length === 0) overall = stage === null ? null : stage * 100;
    else if (!runFiles) overall = videoShare * 100;
    // The images are a small part of the wait.
    else overall = progress.stage === "files" ? (stage ?? 0) * 8 : 8 + videoShare * 92;
  }
  const runningLabel = (() => {
    if (!progress) return t`En cours…`;
    const total = Math.max(progress.total, 1);
    if (progress.stage === "videos") {
      const current = Math.min(progress.done + 1, total);
      return t`Vidéo ${current} sur ${total}…`;
    }
    const done = progress.done;
    return progress.total > 0 ? t`${done} sur ${total}…` : t`En cours…`;
  })();

  const runCount =
    (filesOn ? plan.fileCount : 0) + imageGroups.reduce((sum, item) => sum + item.inputs.length, 0) + runVideos.length;
  const cta =
    (filesOn && videosOn) || extraGroups
      ? plural(runCount, { one: "Convertir # fichier", other: "Convertir # fichiers" })
      : videosOn
        ? videoPlan.cta
        : filesOn
          ? plan.cta
          : t`Choisis au moins un format`;
  const problem =
    filesOn && plan.problem
      ? plan.problem
      : videosOn && videoPlan.problem
        ? videoPlan.problem
        : ([...imageGroups, ...videoGroups].find((item) => item.plan.problem)?.plan.problem ?? "");

  // ---- the two groups of settings

  const imageCount =
    images.filter((info) => !ownImage(ownerOf(fileInputs, info.path))).length || groupFiles.length;
  const fileGroupLabel = grouped
    ? scenario === "images"
      ? imageCount > 1
        ? t`Images en`
        : t`Image en`
      : scenario === "single-pdf"
        ? t`Que faire de ce PDF ?`
        : t`Fichiers en`
    : undefined;
  const fileGroupCount =
    scenario === "images"
      ? plural(imageCount, { one: "# image", other: "# images" })
      : plural(groupFiles.length, { one: "# fichier", other: "# fichiers" });

  const fileSettings = (
    <>
      <ChoiceSection
        inputs={groupFiles}
        settings={settings}
        onChoose={choose}
        previewSize={exportPreviewSize}
        batch={plan.kind === "batch"}
        label={fileGroupLabel}
        count={grouped ? fileGroupCount : undefined}
        aside={mixed ? aside.files : undefined}
        onAside={(value) => setAside((current) => ({ ...current, files: value }))}
      />
      {mixed && aside.files ? null : imageFormat ? (
        <ExportSettings
          format={imageFormat}
          context={exportCtx}
          batch={plan.kind === "batch"}
          onImageChange={setExportImage}
          onFileChange={setExportFile}
        />
      ) : (
        <ChoiceSettings
          plan={plan}
          settings={settings}
          onPreset={setPreset}
          onLighten={setLighten}
          onLevel={setLevel}
          onTarget={setTarget}
          onPageAction={changePageAction}
          onSelection={setSelection}
          onRotation={setRotation}
          onRotationPages={setRotationPages}
        />
      )}
    </>
  );

  const videoSettings = (
    <>
      <VideoChoiceSection
        inputs={groupVideos}
        settings={video}
        infos={keptInfos}
        eco={eco}
        onChoose={chooseVideo}
        label={grouped ? (groupVideos.length > 1 ? t`Vidéos en` : t`Vidéo en`) : undefined}
        count={grouped ? plural(groupVideos.length, { one: "# vidéo", other: "# vidéos" }) : undefined}
        aside={mixed ? aside.videos : undefined}
        onAside={(value) => setAside((current) => ({ ...current, videos: value }))}
      />
      {mixed && aside.videos ? null : (
        <VideoSettingsTabs settings={video} inputs={groupVideos} infos={keptInfos} onChange={setVideo} />
      )}
    </>
  );

  // ---- the groups of their own

  /** Sends one video to another choice than its group's; null brings it back. */
  function convertVideo(path: string, next: VideoChoice | null) {
    // Alone, a video has no group to leave: its choice is the group's.
    if (videoInputs.length === 1) {
      if (next) chooseVideo(next);
      return;
    }
    const own = { ...videoOwn };
    if (next === null || next === video.choice) delete own[path];
    else own[path] = next;
    const away = videoInputs.flatMap((input) => {
      const choice = own[input.path];
      return choice && choice !== video.choice ? [choice] : [];
    });
    // Every video gone the same way: that is the group's choice now.
    if (away.length === videoInputs.length && new Set(away).size === 1) {
      setVideo(videoExtra[away[0]] ?? ownVideoSettings(video, away[0]));
      setVideoOwn({});
      setGroup("videos");
      return;
    }
    if (next && next !== video.choice && !videoExtra[next]) {
      setVideoExtra((current) => ({ ...current, [next]: ownVideoSettings(video, next) }));
    }
    setVideoOwn(own);
    setGroup(next && next !== video.choice ? `video:${next}` : "videos");
  }

  /** The choice of the main video group; the videos that had it on their own join it back. */
  function chooseVideo(next: VideoChoice) {
    setVideo((current) => ({ ...current, choice: next }));
    setVideoOwn((current) => Object.fromEntries(Object.entries(current).filter(([, choice]) => choice !== next)));
  }

  /** Moves a whole group of its own to another choice: the group's own choice merges it back. */
  function moveVideoGroup(from: VideoGroup, next: VideoChoice) {
    if (next !== video.choice && !videoExtra[next]) {
      setVideoExtra((current) => ({ ...current, [next]: { ...from.settings, choice: next } }));
    }
    setVideoOwn((current) => {
      const own = { ...current };
      for (const input of from.inputs) {
        if (next === video.choice) delete own[input.path];
        else own[input.path] = next;
      }
      return own;
    });
    setGroup(next === video.choice ? "videos" : `video:${next}`);
  }

  /** Sends one image to another format than its group's; null brings it back. */
  function convertImage(path: string, next: ImageFormat | null) {
    const files = fileInputs.filter((input) => !input.directory);
    if (fileInputs.length === 1) {
      if (next) choose(next);
      return;
    }
    const own = { ...imageOwn };
    if (next === null || next === imageFormat) delete own[path];
    else own[path] = next;
    const away = files.flatMap((input) => {
      const format = own[input.path];
      return format && format !== imageFormat ? [format] : [];
    });
    if (away.length === fileInputs.length && new Set(away).size === 1) {
      choose(away[0]);
      setImageOwn({});
      return;
    }
    setImageOwn(own);
    setGroup(next && next !== imageFormat ? `image:${next}` : "files");
  }

  function moveImageGroup(from: ImageGroup, next: ImageFormat) {
    setImageOwn((current) => {
      const own = { ...current };
      for (const input of from.inputs) {
        if (next === imageFormat) delete own[input.path];
        else own[input.path] = next;
      }
      return own;
    });
    setGroup(next === imageFormat ? "files" : `image:${next}`);
  }

  /** The settings of a group, open in the panel. */
  const groupSettings = (key: GroupKey) => {
    if (key === "files") return fileSettings;
    if (key === "videos") return videoSettings;
    const videoGroup = videoGroups.find((item) => item.key === key);
    if (videoGroup) {
      const count = videoGroup.inputs.length;
      return (
        <>
          <VideoChoiceSection
            inputs={videoGroup.inputs}
            settings={videoGroup.settings}
            infos={keptInfos}
            eco={eco}
            onChoose={(next) => moveVideoGroup(videoGroup, next)}
            label={count > 1 ? t`Vidéos en` : t`Vidéo en`}
            count={plural(count, { one: "# vidéo", other: "# vidéos" })}
          />
          <VideoSettingsTabs
            settings={videoGroup.settings}
            inputs={videoGroup.inputs}
            infos={keptInfos}
            onChange={(next) => setVideoExtra((current) => ({ ...current, [videoGroup.choice]: next }))}
          />
        </>
      );
    }
    const imageGroup = imageGroups.find((item) => item.key === key);
    if (!imageGroup) return null;
    const count = imageGroup.inputs.length;
    const label = count > 1 ? t`Images en` : t`Image en`;
    return (
      <Section label={label} aside={plural(count, { one: "# image", other: "# images" })}>
        <OptionList<ImageFormat>
          aria-label={label}
          value={imageGroup.format}
          onValueChange={(next) => moveImageGroup(imageGroup, next)}
          options={IMAGE_FORMATS.map((format) => choiceItem(format, imageGroup.inputs, settings, null) as OptionItem<ImageFormat>)}
        />
        <Hint>{t`Qualité, dimensions et nom suivent les réglages des autres images.`}</Hint>
      </Section>
    );
  };

  /** A group whose settings are folded: what it becomes. */
  const foldedOf = (key: GroupKey): { tile: ReactNode; title: string; summary: string } => {
    if (key === "files") {
      return {
        tile: mixed && aside.files ? <TypeTile kind="file" size="sm" icon="x" /> : choiceTile(choice),
        title:
          mixed && aside.files
            ? t`${fileGroupCount} de côté`
            : scenario === "images"
              ? imageGroupTitle(plan.format, imageCount)
              : choiceLabel(choice),
        summary: mixed && aside.files ? t`Dans la liste, sans conversion` : fileSummary(imageFormat, exportImage, plan.estimate),
      };
    }
    if (key === "videos") {
      return {
        tile: mixed && aside.videos ? <TypeTile kind="file" size="sm" icon="x" /> : videoTile(video.choice),
        title:
          mixed && aside.videos
            ? plural(groupVideos.length, { one: "# vidéo de côté", other: "# vidéos de côté" })
            : videoGroupTitle(video.choice, groupVideos.length),
        summary:
          mixed && aside.videos
            ? t`Dans la liste, sans conversion`
            : [videoPlan.summary, videoPlan.estimate !== null ? `≈ ${sizeLabel(videoPlan.estimate)}` : ""]
                .filter(Boolean)
                .join(" · "),
      };
    }
    const videoGroup = videoGroups.find((item) => item.key === key);
    if (videoGroup) {
      return {
        tile: videoTile(videoGroup.choice),
        title: videoGroupTitle(videoGroup.choice, videoGroup.inputs.length),
        summary: [videoGroup.plan.summary, videoGroup.plan.estimate !== null ? `≈ ${sizeLabel(videoGroup.plan.estimate)}` : ""]
          .filter(Boolean)
          .join(" · "),
      };
    }
    const imageGroup = imageGroups.find((item) => item.key === key)!;
    return {
      tile: choiceTile(imageGroup.format),
      title: imageGroupTitle(imageGroup.format, imageGroup.inputs.length),
      summary: imageGroup.plan.estimate !== null ? `≈ ${sizeLabel(imageGroup.plan.estimate)}` : "",
    };
  };

  /** « Convertir en » for the video open in its preview. */
  const videoMenu = (path: string) => {
    const alone = videoInputs.length === 1;
    const own = ownVideo(path);
    const sizeFor = (choice: VideoChoice) => {
      const settings = choice === video.choice ? video : (videoExtra[choice] ?? ownVideoSettings(video, choice));
      const estimate = videoPlanOf([{ path, size: 0 }], settings, keptInfos, eco, true).estimate;
      return estimate !== null ? `≈ ${sizeLabel(estimate)}` : undefined;
    };
    const info = keptInfos.find((item) => item.path === path);
    const option = (choice: VideoChoice) => ({
      value: choice,
      tile: videoTile(choice),
      label: VIDEO_LABEL[choice],
      size: sizeFor(choice),
      heavy: choice === "gif" && (info?.duration ?? 0) > 15,
    });
    return (
      <ConvertMenu
        caption={alone ? undefined : t`Les vidéos sortent en ${VIDEO_LABEL[video.choice]}`}
        group={alone ? undefined : { ...option(video.choice), value: null }}
        options={VIDEO_CHOICES.filter((choice) => alone || choice !== video.choice).map(option)}
        value={alone ? video.choice : own}
        onChange={(next) => convertVideo(path, next as VideoChoice | null)}
      />
    );
  };

  /** « Convertir en » for the image open in its preview: only a file of the list can leave its group. */
  const imageMenu = (path: string) => {
    if (!imageFormat || !fileInputs.some((input) => input.path === path && !input.directory)) return undefined;
    const alone = fileInputs.length === 1;
    const own = ownImage(path);
    const input = fileInputs.find((item) => item.path === path)!;
    const option = (format: ImageFormat) => {
      const estimate = planOf([input], { ...settings, choice: format }).estimate;
      return {
        value: format,
        tile: choiceTile(format),
        label: FORMAT_LABEL[format],
        size: estimate !== null ? `≈ ${sizeLabel(estimate)}` : undefined,
      };
    };
    return (
      <ConvertMenu
        caption={alone ? undefined : t`Les images sortent en ${FORMAT_LABEL[imageFormat]}`}
        group={alone ? undefined : { ...option(imageFormat), value: null }}
        options={IMAGE_FORMATS.filter((format) => alone || format !== imageFormat).map(option)}
        value={alone ? imageFormat : own}
        onChange={(next) => convertImage(path, next as ImageFormat | null)}
      />
    );
  };

  return (
    <TooltipProvider>
      {inputs.length === 0 ? (
        <EmptyState dragging={dragging} error={error} onPick={(directory) => void pickInputs(directory)} />
      ) : (
        <div {...stylex.props(styles.root)}>
          <div {...stylex.props(styles.body)}>
            {videoPreviewing ? (
              <VideoPreview
                videos={videoInputs.flatMap((input) => videoInfos.filter((info) => info.path === input.path))}
                path={videoPreviewing}
                trim={trims[videoPreviewing] ?? null}
                onTrim={(path, trim) =>
                  setTrims((current) => {
                    const next = { ...current };
                    if (trim) next[path] = trim;
                    else delete next[path];
                    return next;
                  })
                }
                estimate={previewVideoPlan.estimateFor({ path: videoPreviewing, size: 0 })}
                kept={
                  progress?.files.get(videoPreviewing)?.kept ??
                  previewVideoPlan.keptFor({ path: videoPreviewing, size: 0 })
                }
                written={progress?.files.get(videoPreviewing)?.size}
                output={placed ? null : progress?.files.get(videoPreviewing)?.output}
                gif={(ownVideo(videoPreviewing) ?? (videosOn ? video.choice : null)) === "gif"}
                convert={phase === "ready" ? videoMenu(videoPreviewing) : undefined}
                onSelect={openVideo}
                onClose={() => setVideoPreview(null)}
              />
            ) : previewing && previewFormat ? (
              <Preview
                format={previewFormat}
                context={exportCtx}
                images={images}
                path={previewing}
                render={renderedPreview}
                convert={phase === "ready" ? imageMenu(previewing) : undefined}
                onSelect={setPreviewPath}
                onClose={() => setPreviewPath(null)}
              />
            ) : (
              <FileList
                files={groupFiles}
                videos={groupVideos}
                plan={plan}
                videoPlan={videoPlan}
                videoInfos={videoInfos}
                phase={phase}
                pageCount={pageCount}
                failures={failures}
                results={progress?.files ?? NO_RESULTS}
                advance={advance}
                filesFinished={progress?.stage === "videos"}
                aside={mixed ? aside : undefined}
                imageGroups={imageGroups}
                videoGroups={videoGroups}
                grouped={grouped}
                openGroup={grouped ? openGroup : undefined}
                groupTo={{
                  files: scenario === "images" ? FORMAT_LABEL[plan.format] : choiceLabel(choice),
                  videos: VIDEO_LABEL[video.choice],
                }}
                onGroup={setGroup}
                onRemove={remove}
                onMove={move}
                onAdd={() => void pickInputs(false)}
                onClear={clearAll}
                onOpen={imageFormat && phase !== "running" && !(mixed && aside.files) ? openPreview : undefined}
                trims={trims}
                onOpenVideo={phase !== "running" ? (input) => openVideo(input.path) : undefined}
              />
            )}
            <aside {...stylex.props(styles.inspector)} aria-label={t`Réglages`}>
              {phase === "done" && report ? (
                <DonePanel
                  title={
                    (filesOn && videosOn) || extraGroups
                      ? plural(report.converted, { one: "# fichier converti", other: "# fichiers convertis" })
                      : videosOn
                        ? videoPlan.doneTitle(report.converted)
                        : doneTitle(plan, report, fileInputs, settings)
                  }
                  report={report}
                  failures={report.failures.length}
                  error={error}
                  placed={placed}
                  placing={placing}
                  sideLabel={oneFolder ? t`À côté des originaux` : t`Dans ${fileName(sideFolder)}`}
                  pickLabel={oneFile ? t`Enregistrer sous…` : t`Choisir un dossier…`}
                  onPlace={(where) => void place(where)}
                  onReveal={(path) => void reveal(path)}
                  onStartOver={startOver}
                  onDiscard={discardAndStartOver}
                />
              ) : (
                <>
                  <div
                    ref={settingsPane}
                    {...stylex.props(styles.settings, running && styles.settingsBusy)}
                    aria-disabled={running}
                  >
                    {hasVideos && !videoSupport && (
                      <Callout tone="warning" title={t`FFmpeg est introuvable`}>
                        {t`Les vidéos en ont besoin. Installe FFmpeg sur cet ordinateur, puis relance l’app.`}
                      </Callout>
                    )}
                    {grouped ? (
                      <>
                        {mixed && (
                          <p {...stylex.props(styles.mixNote)}>
                            {t`Tu as déposé des images et des vidéos. Choisis un format pour chaque groupe.`}
                          </p>
                        )}
                        {groupKeys.map((key, index) =>
                          key === openGroup ? (
                            // One rule between neighbours only: none against the panel's top, and none
                            // at the bottom when the card is last (the "Mode rapide" row draws its own).
                            <div
                              key={key}
                              {...stylex.props(
                                styles.groupCard,
                                (index > 0 || mixed) && styles.groupCardTop,
                                index < groupKeys.length - 1 && styles.groupCardBottom,
                              )}
                            >
                              {groupSettings(key)}
                            </div>
                          ) : (
                            <FoldedGroup key={key} {...foldedOf(key)} onOpen={() => setGroup(key)} />
                          ),
                        )}
                      </>
                    ) : openGroup === "videos" ? (
                      videoSettings
                    ) : (
                      fileSettings
                    )}
                    {(videosOn || (filesOn && imageFormat)) && (
                      <div {...stylex.props(styles.inspectorEnd)}>
                        <SwitchRow
                          label={t`Mode rapide`}
                          description={t`Utilise tous les cœurs et convertit plus de fichiers à la fois.`}
                          checked={fast}
                          onCheckedChange={setFast}
                        />
                      </div>
                    )}
                  </div>
                  <footer {...stylex.props(styles.footer)}>
                    {stopped && (
                      <Callout tone="info" title={t`Conversion arrêtée`}>
                        {stopped}
                      </Callout>
                    )}
                    <Estimate
                      before={before}
                      after={after}
                      exact={exact}
                      label={running ? runningLabel : exact ? t`Total mesuré` : t`Total estimé`}
                    />
                    {anyVideos && !running && videoSeconds !== null && (
                      <div {...stylex.props(styles.estimate)}>
                        <span {...stylex.props(styles.secondary)}>{t`Durée`}</span>
                        <span {...stylex.props(styles.estimateSizes)}>
                          ≈ <span {...stylex.props(styles.strong)}>{durationLabel(videoSeconds)}</span>
                          {fast ? ` · ${t`mode rapide`}` : ""}
                        </span>
                      </div>
                    )}
                    {running && <Progress value={overall} label={t`Conversion en cours`} />}
                    {error && (
                      <Callout tone="danger" title={t`La conversion n’a pas abouti`} role="alert">
                        {error}
                      </Callout>
                    )}
                    {problem && !(filesOn && plan.kind === "compress" && target.trim()) && (
                      <p {...stylex.props(styles.problem)}>{problem}</p>
                    )}
                    {running && runVideos.length > 0 ? (
                      <Button size="lg" fullWidth disabled={stopping} onClick={stop}>
                        {stopping ? t`Arrêt…` : t`Arrêter`}
                      </Button>
                    ) : (
                      <Button
                        variant="primary"
                        size="lg"
                        fullWidth
                        kbd={running ? undefined : `${MOD}↵`}
                        loading={running}
                        disabled={!canRun && !running}
                        onClick={() => void run()}
                      >
                        {running ? t`Conversion…` : cta}
                      </Button>
                    )}
                  </footer>
                </>
              )}
            </aside>
          </div>
        </div>
      )}
      {cleared && (
        <div {...stylex.props(styles.toast)} role="status">
          <span>
            {cleared.inputs.some((input) => input.directory)
              ? plural(cleared.inputs.length, { one: "# élément retiré", other: "# éléments retirés" })
              : plural(cleared.inputs.length, { one: "# fichier retiré", other: "# fichiers retirés" })}
          </span>
          <Button variant="ghost" size="sm" title={t`Annuler (${MOD}Z)`} xstyle={styles.toastAction} onClick={undoClear}>
            {t`Annuler`}
          </Button>
        </div>
      )}
      {dragging && inputs.length > 0 && (
        <div {...stylex.props(styles.overlay)} aria-hidden="true">
          <div {...stylex.props(styles.overlayZone)}>
            <Icon name="plus" size={18} />
            {t`Dépose pour ajouter`}
          </div>
        </div>
      )}
    </TooltipProvider>
  );
}


// ---------------------------------------------------------------- empty state

const HOME_KINDS: FileKind[] = ["heic", "png", "mp4", "webp", "pdf"];

/** The home tiles fan out like a hand of cards: the middle one on top, the outer ones underneath. */
const fan = stylex.create({
  a: { transform: "rotate(-14deg) translateY(6px)" },
  b: { transform: "rotate(-7deg) translateY(1px)", zIndex: 1 },
  c: { zIndex: 2 },
  d: { transform: "rotate(7deg) translateY(1px)", zIndex: 1 },
  e: { transform: "rotate(14deg) translateY(6px)" },
});
const FAN = [fan.a, fan.b, fan.c, fan.d, fan.e];

function EmptyState({
  dragging,
  error,
  onPick,
}: {
  dragging: boolean;
  error: string;
  onPick: (directory: boolean) => void;
}) {
  return (
    <main {...stylex.props(styles.emptyRoot)}>
      <div {...stylex.props(styles.dropZone, dragging && styles.dropZoneActive)}>
        <div {...stylex.props(styles.tiles)} aria-hidden="true">
          {HOME_KINDS.map((kind, index) => (
            <span key={kind} {...stylex.props(styles.fanTile, FAN[index])}>
              <TypeTile kind={kind} size="lg" />
            </span>
          ))}
        </div>
        <div {...stylex.props(styles.emptyText)}>
          <h1 {...stylex.props(styles.emptyTitle)}>{dragging ? t`Lâche pour ajouter` : t`Dépose tes fichiers`}</h1>
          <p {...stylex.props(styles.emptySubtitle)}>
            {t`Photos, PDF ou vidéos. Le format se choisit ensuite, selon ce que tu as déposé.`}
          </p>
        </div>
        <div {...stylex.props(styles.emptyActions)}>
          <Button variant="primary" size="lg" kbd={`${MOD}O`} onClick={() => onPick(false)}>
            {t`Choisir des fichiers`}
          </Button>
          <Button size="lg" onClick={() => onPick(true)}>
            <span {...stylex.props(styles.folderGlyph)}>
              <Icon name="folder" size={15} />
            </span>
            {t`Choisir un dossier`}
          </Button>
        </div>
        {error && (
          <p {...stylex.props(styles.problem)} role="alert">
            {error}
          </p>
        )}
        <p {...stylex.props(styles.privacy)}>
          <Icon name="lock" size={13} />
          {t`Tout reste sur ton ordinateur. Rien n’est envoyé en ligne.`}
        </p>
      </div>
      <LanguageMenu />
    </main>
  );
}

/** The language of the interface: the system's, or one picked by hand. */
function LanguageMenu() {
  const [picked, setPicked] = useState<Locale | null>(savedLocale);
  const label = t`Langue`;
  return (
    <label {...stylex.props(styles.language)}>
      <Icon name="globe" size={13} />
      <span {...stylex.props(styles.srOnly)}>{label}</span>
      <select
        aria-label={label}
        value={picked ?? "system"}
        onChange={(event) => {
          const value = event.currentTarget.value;
          const next = value === "system" ? null : (value as Locale);
          setPicked(next);
          void chooseLocale(next);
        }}
        {...stylex.props(styles.languageSelect)}
      >
        <option value="system">
          {t`Langue du système`} ({LOCALE_NAMES[systemLocale()]})
        </option>
        {LOCALES.map((locale) => (
          <option key={locale} value={locale} lang={locale}>
            {LOCALE_NAMES[locale]}
          </option>
        ))}
      </select>
    </label>
  );
}

// ---------------------------------------------------------------- file list

function metaOf(input: Input, pageCount: number | null) {
  if (input.directory) return plural(input.items, { one: "Dossier · # image", other: "Dossier · # images" });
  const kind = FILE_KINDS[fileKindOf(input.path)].label;
  if (isPdf(input) && pageCount) return plural(pageCount, { one: `${kind} · # page`, other: `${kind} · # pages` });
  return kind;
}

/** Previews already asked of Rust, so rows re-rendering never ask twice. */
const previews = new Map<string, Promise<string | null>>();

function previewOf(path: string) {
  let pending = previews.get(path);
  if (!pending) {
    pending = invoke<string>("thumbnail", { path }).catch(() => null);
    previews.set(path, pending);
  }
  return pending;
}

function usePreview(path: string, enabled: boolean) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    setSrc(null);
    if (!enabled) return;
    let disposed = false;
    previewOf(path).then((value) => !disposed && setSrc(value));
    return () => {
      disposed = true;
    };
  }, [path, enabled]);
  return src;
}

/** The file itself when it can be previewed, with its type as a small badge; the type tile otherwise. */
function FileThumb({ input, kind }: { input: Input; kind: FileKind }) {
  const src = usePreview(input.path, !input.directory && kind !== "file");
  return (
    <span {...stylex.props(styles.thumbSlot)}>
      {src ? (
        <>
          <img src={src} alt="" {...stylex.props(styles.thumb)} />
          <span {...stylex.props(styles.thumbBadge)}>
            <TypeTile kind={kind} size="xs" />
          </span>
        </>
      ) : (
        <TypeTile kind={kind} size="md" />
      )}
    </span>
  );
}

/** A frame of the video, wide as videos are, with its length in a corner. */
function VideoThumb({
  path,
  kind,
  duration,
  trimmed,
}: {
  path: string;
  kind: FileKind;
  duration: number | null;
  /** The kept part, as shares of the whole video: a yellow line along the bottom. */
  trimmed?: { start: number; end: number } | null;
}) {
  const src = usePreview(path, true);
  return (
    <span {...stylex.props(styles.videoSlot)}>
      {src ? <img src={src} alt="" {...stylex.props(styles.videoThumb)} /> : <TypeTile kind={kind} size="xs" />}
      {duration !== null && <span {...stylex.props(styles.duration)}>{clockLabel(duration)}</span>}
      {trimmed ? (
        <span {...stylex.props(styles.trimLine)} aria-hidden="true">
          <span
            {...stylex.props(styles.trimLineKept)}
            style={{ left: `${trimmed.start * 100}%`, width: `${(trimmed.end - trimmed.start) * 100}%` }}
          />
        </span>
      ) : null}
    </span>
  );
}

/** `74 % · 0:22`: how far a video is, and how long is left once that can be told. */
function advanceLabel(advance: Advance) {
  const percent = new Intl.NumberFormat(currentLocale(), { style: "percent" }).format(Math.round(advance.fraction * 100) / 100);
  const gained = advance.fraction - advance.from;
  const elapsed = (Date.now() - advance.since) / 1000;
  if (gained < 0.02 || elapsed < 2) return percent;
  return `${percent} · ${clockLabel((elapsed * (1 - advance.fraction)) / gained)}`;
}

function FileList({
  files,
  videos,
  plan,
  videoPlan,
  videoInfos,
  phase,
  pageCount,
  failures,
  results,
  advance,
  filesFinished,
  aside,
  imageGroups,
  videoGroups,
  grouped,
  openGroup,
  groupTo,
  onGroup,
  onRemove,
  onMove,
  onAdd,
  onClear,
  onOpen,
  trims,
  onOpenVideo,
}: {
  /** Images, PDF and folders. */
  files: Input[];
  videos: Input[];
  plan: Plan;
  videoPlan: VideoPlan;
  videoInfos: VideoInfo[];
  phase: Phase;
  pageCount: number | null;
  failures: Map<string, string[]>;
  /** Files already finished in the running (or last) batch, by path. */
  results: Map<string, FileResult>;
  /** Videos being encoded, by path. */
  advance: Map<string, Advance>;
  /** The images of a mixed run are written: the videos are being encoded. */
  filesFinished: boolean;
  /** Mixed selection only: the groups left aside. */
  aside?: Record<MainKey, boolean>;
  /** Files sent to another format than their group's, one group per format. */
  imageGroups: ImageGroup[];
  videoGroups: VideoGroup[];
  /** Several groups: each gets a header. */
  grouped: boolean;
  /** The group whose settings are open, when there are several. */
  openGroup?: GroupKey;
  /** What each main group becomes: "WebP", "MP4". */
  groupTo: Record<MainKey, string>;
  onGroup: (group: GroupKey) => void;
  onRemove: (path: string) => void;
  onMove: (path: string, direction: -1 | 1) => void;
  onAdd: () => void;
  /** Empties the whole list. */
  onClear: () => void;
  /** Opens the preview of a row; absent when the output has none. */
  onOpen?: (input: Input) => void;
  /** The part kept of some videos, by path. */
  trims: Record<string, Trim>;
  /** Opens a video in its preview, where it can be trimmed. */
  onOpenVideo?: (input: Input) => void;
}) {
  const inputs = [
    ...files,
    ...imageGroups.flatMap((item) => item.inputs),
    ...videos,
    ...videoGroups.flatMap((item) => item.inputs),
  ];
  const filesOn = files.length > 0 && !aside?.files;
  const videosOn = videos.length > 0 && !aside?.videos;
  const anyVideos = videosOn || videoGroups.length > 0;
  const merge = filesOn && plan.kind === "merge";
  const ready = phase === "ready";
  const running = phase === "running";
  const fileEstimates = filesOn && plan.kind !== "merge" && plan.kind !== "organize";
  const showEstimate =
    (phase !== "done" || results.size > 0) && (fileEstimates || anyVideos || imageGroups.length > 0);
  const total = inputs.reduce((sum, input) => sum + input.size, 0);
  const infoOf = new Map(videoInfos.map((info) => [info.path, info]));

  const counts = new Map<FileKind, number>();
  for (const input of inputs) {
    const kind = fileKindOf(input.path, input.directory);
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }

  const columns: ColumnWidth[] = [
    ...(merge ? [68] : []),
    "auto",
    80,
    ...(showEstimate ? [128] : []),
    merge && ready ? 118 : running && anyVideos ? 112 : 58,
  ];

  /** Groups folded in the list: their rows hide, their header stays. */
  const [folded, setFolded] = useState<Partial<Record<GroupKey, boolean>>>({});

  const groupHeader = (key: GroupKey) => {
    if (!grouped) return null;
    const imageGroup = imageGroups.find((item) => item.key === key);
    const videoGroup = videoGroups.find((item) => item.key === key);
    const off = (key === "files" || key === "videos") && Boolean(aside?.[key]);
    const images = Boolean(imageGroup) || (key === "files" && scenarioOf(files) === "images");
    const size = imageGroup
      ? imageGroup.inputs.length
      : videoGroup
        ? videoGroup.inputs.length
        : key === "videos"
          ? videos.length
          : images
            ? plan.fileCount
            : files.length;
    const count =
      key === "videos" || videoGroup
        ? plural(size, { one: "# vidéo", other: "# vidéos" })
        : images
          ? plural(size, { one: "# image", other: "# images" })
          : plural(size, { one: "# fichier", other: "# fichiers" });
    const to = imageGroup
      ? FORMAT_LABEL[imageGroup.format]
      : videoGroup
        ? VIDEO_LABEL[videoGroup.choice]
        : groupTo[key as MainKey];
    const left =
      key === "files" && !images
        ? plural(size, { one: "laissé de côté", other: "laissés de côté" })
        : key === "videos"
          ? t({ message: plural(size, { one: "laissée de côté", other: "laissées de côté" }), context: "videos" })
          : plural(size, { one: "laissée de côté", other: "laissées de côté" });
    return (
      <tr key={`group-${key}`}>
        <td colSpan={columns.length} {...stylex.props(styles.groupRow, openGroup === key && styles.groupRowOpen)}>
          <div {...stylex.props(styles.groupRowBody)}>
            <Collapsible.Trigger className={cx(styles.groupToggle)}>
              <span {...stylex.props(styles.groupChevron, folded[key] && styles.groupChevronFolded)}>
                <Icon name="chevronDown" size={14} />
              </span>
              <span {...stylex.props(styles.groupRowTitle)}>{count}</span>
              {off ? (
                <span {...stylex.props(styles.groupRowTo)}>{left}</span>
              ) : (
                <span {...stylex.props(styles.groupRowTo)}>
                  → <span {...stylex.props(styles.strong)}>{to}</span>
                </span>
              )}
            </Collapsible.Trigger>
            {ready && openGroup !== key && (
              <Button variant="ghost" size="sm" xstyle={styles.groupRowAction} onClick={() => onGroup(key)}>
                {t`Réglages`}
              </Button>
            )}
          </div>
        </td>
      </tr>
    );
  };

  /** A group of a mixed selection: its header opens and closes its rows. */
  const group = (key: GroupKey, rows: ReactNode[]) =>
    rows.length > 0 && (
      <Collapsible.Root
        key={key}
        open={!folded[key]}
        onOpenChange={(open) => setFolded((current) => ({ ...current, [key]: !open }))}
        // The rows stay rows of the one table: the root adds no element of its own.
        render={(props) => <Fragment>{props.children}</Fragment>}
      >
        <tbody>{groupHeader(key)}</tbody>
        <Collapsible.Panel render={<tbody />}>{rows}</Collapsible.Panel>
      </Collapsible.Root>
    );

  const removeButton = (input: Input) => (
    <IconButton icon="x" label={t`Retirer ${fileName(input.path)}`} onClick={() => onRemove(input.path)} />
  );

  const fileRow = (input: Input, index: number, rowPlan: Plan = plan, rowOn = filesOn) => {
    const rowEstimates = rowOn && rowPlan.kind !== "merge" && rowPlan.kind !== "organize";
    const kind = fileKindOf(input.path, input.directory);
    const result = input.directory ? undefined : results.get(input.path);
    const reasons = failures.get(input.path) ?? (result?.error ? [result.error] : undefined);
    const estimate = rowEstimates ? rowPlan.estimateFor(input) : null;
    // The real size once the file is written, the estimate before.
    const measured = result?.size != null;
    const shown = measured ? result.size : result || phase === "done" ? null : estimate;
    const finishedRow =
      rowOn && (phase === "done" || (running && (result !== undefined || filesFinished)));
    const status: Status | null = finishedRow ? (reasons ? "error" : "success") : running && rowOn ? "running" : null;
    let meta: ReactNode = metaOf(input, pageCount);
    if (input.directory && running && rowOn) {
      const finished = [...results.keys()].filter((path) => isInside(path, input.path)).length;
      meta = plural(input.items, { one: `Dossier · ${finished} sur # image`, other: `Dossier · ${finished} sur # images` });
    }
    if (reasons) {
      meta = input.directory
        ? `${plural(reasons.length, { one: "# image non convertie", other: "# images non converties" })} · ${reasons[0]}`
        : reasons[0];
    }
    const opens = Boolean(onOpen) && kind !== "pdf";
    return (
      <TableRow
        key={input.path}
        // The row opens the preview: by click, or Enter and Space once focused.
        interactive={opens}
        tabIndex={opens ? 0 : undefined}
        title={opens ? t`Ouvrir l’aperçu` : undefined}
        onClick={
          onOpen
            ? (event) => {
                if ((event.target as HTMLElement).closest("button, a, input")) return;
                onOpen(input);
              }
            : undefined
        }
        onKeyDown={
          onOpen && opens
            ? (event) => {
                if (event.target !== event.currentTarget || (event.key !== "Enter" && event.key !== " ")) return;
                event.preventDefault();
                onOpen(input);
              }
            : undefined
        }
      >
        {merge && (
          <TableCell numeric muted>
            {index + 1}
          </TableCell>
        )}
        <TableCell>
          <div {...stylex.props(styles.nameCell, !rowOn && styles.dimmed)}>
            <FileThumb input={input} kind={kind} />
            <div {...stylex.props(styles.nameText)}>
              <span {...stylex.props(styles.name)} title={input.path}>
                {fileName(input.path)}
              </span>
              <span {...stylex.props(styles.meta, reasons && styles.metaError)}>
                {meta}
              </span>
            </div>
          </div>
        </TableCell>
        <TableCell align="end" numeric muted>
          {sizeLabel(input.size)}
        </TableCell>
        {showEstimate && (
          <TableCell align="end" numeric>
            {rowOn && shown != null && (
              <span {...stylex.props(styles.estimateCell)}>
                {measured ? "" : "≈ "}
                {sizeLabel(shown)}
                <span {...stylex.props(styles.delta, shown > input.size && styles.deltaWorse)}>
                  {deltaLabel(input.size, shown)}
                </span>
              </span>
            )}
          </TableCell>
        )}
        <TableCell align="end">
          <div {...stylex.props(styles.rowActions)}>
            {status ? (
              <StatusIcon status={status} label={reasons ? t`Échec : ${reasons[0]}` : undefined} />
            ) : ready ? (
              <>
                {merge && (
                  <>
                    <IconButton
                      icon="chevronUp"
                      size="sm"
                      label={t`Monter ${fileName(input.path)}`}
                      disabled={index === 0}
                      onClick={() => onMove(input.path, -1)}
                    />
                    <IconButton
                      icon="chevronDown"
                      size="sm"
                      label={t`Descendre ${fileName(input.path)}`}
                      disabled={index === files.length - 1}
                      onClick={() => onMove(input.path, 1)}
                    />
                  </>
                )}
                {removeButton(input)}
              </>
            ) : null}
          </div>
        </TableCell>
      </TableRow>
    );
  };

  const videoRow = (input: Input, rowPlan: VideoPlan = videoPlan, rowOn = videosOn) => {
    const kind = fileKindOf(input.path);
    const info = infoOf.get(input.path);
    const result = results.get(input.path);
    const reasons = failures.get(input.path) ?? (result?.error ? [result.error] : undefined);
    const measured = result?.size != null;
    const shown = measured ? result.size : result || phase === "done" ? null : rowPlan.estimateFor(input);
    const finishedRow = rowOn && (phase === "done" || (running && result !== undefined));
    // Converting it would gain nothing: the original is kept as it is.
    const kept = result ? Boolean(result.kept) && !result.error : phase !== "done" && rowPlan.keptFor(input);
    const going = running && rowOn && !result ? advance.get(input.path) : undefined;
    let meta: ReactNode = [
      FILE_KINDS[kind].label,
      info ? definitionLabel(info) : "",
      info && !info.hasAudio ? t`sans son` : "",
    ]
      .filter(Boolean)
      .join(" · ");
    const trim = info ? trimWithin(trims[input.path], info.duration) : null;
    if (reasons) meta = reasons[0];
    else if (rowOn && result?.kept) meta = t`Déjà compressée : gardée telle quelle`;
    else if (trim && info) {
      meta = (
        <>
          {meta}{" "}
          <span {...stylex.props(styles.trimChip)}>
            <Icon name="scissors" size={11} />
            {trimLabel(trim, info.duration)}
          </span>
        </>
      );
    }
    const opensVideo = Boolean(onOpenVideo) && Boolean(info);
    return [
      <TableRow
        key={input.path}
        interactive={opensVideo}
        tabIndex={opensVideo ? 0 : undefined}
        title={opensVideo ? t`Ouvrir pour lire et couper` : undefined}
        onClick={
          opensVideo
            ? (event) => {
                if ((event.target as HTMLElement).closest("button, a, input")) return;
                onOpenVideo!(input);
              }
            : undefined
        }
        onKeyDown={
          opensVideo
            ? (event) => {
                if (event.target !== event.currentTarget || (event.key !== "Enter" && event.key !== " ")) return;
                event.preventDefault();
                onOpenVideo!(input);
              }
            : undefined
        }
      >
        {merge && <TableCell />}
        <TableCell>
          <div {...stylex.props(styles.nameCell, !rowOn && styles.dimmed)}>
            <VideoThumb
              path={input.path}
              kind={kind}
              duration={info ? (trim ? trim.end - trim.start : info.duration) : null}
              trimmed={trim && info ? { start: trim.start / info.duration, end: trim.end / info.duration } : null}
            />
            <div {...stylex.props(styles.nameText)}>
              <span {...stylex.props(styles.name)} title={input.path}>
                {fileName(input.path)}
              </span>
              <span {...stylex.props(styles.meta, reasons && styles.metaError)}>{meta}</span>
            </div>
          </div>
        </TableCell>
        <TableCell align="end" numeric muted>
          {sizeLabel(input.size)}
        </TableCell>
        {showEstimate && (
          <TableCell align="end" numeric>
            {rowOn && kept ? (
              <span {...stylex.props(styles.waiting)} title={t`Elle ne gagnerait rien : l’original est gardé tel quel.`}>
                {t`déjà compressée`}
              </span>
            ) : rowOn && shown != null && shown > 0 && (
              <span {...stylex.props(styles.estimateCell)}>
                {measured ? "" : "≈ "}
                {sizeLabel(shown)}
                <span {...stylex.props(styles.delta, shown > input.size * 1.005 && styles.deltaWorse)}>
                  {deltaLabel(input.size, shown)}
                </span>
              </span>
            )}
          </TableCell>
        )}
        <TableCell align="end" numeric={running}>
          <div {...stylex.props(styles.rowActions)}>
            {finishedRow ? (
              <StatusIcon
                status={reasons ? "error" : "success"}
                label={reasons ? t`Échec : ${reasons[0]}` : undefined}
              />
            ) : going ? (
              <span {...stylex.props(styles.going)}>{advanceLabel(going)}</span>
            ) : running && rowOn ? (
              <span {...stylex.props(styles.waiting)}>{t`En attente`}</span>
            ) : ready ? (
              removeButton(input)
            ) : null}
          </div>
        </TableCell>
      </TableRow>,
      // A thin bar under the row of a video being encoded.
      going ? (
        <tr key={`${input.path}-bar`} aria-hidden="true">
          <td colSpan={columns.length} {...stylex.props(styles.barCell)}>
            <div {...stylex.props(styles.bar)} style={{ width: `${Math.round(going.fraction * 1000) / 10}%` }} />
          </td>
        </tr>
      ) : null,
    ];
  };

  return (
    <section {...stylex.props(styles.list)} aria-labelledby="list-title">
      <div {...stylex.props(styles.listHeader)}>
        <h1 id="list-title" {...stylex.props(styles.listTitle)}>
          {inputs.some((input) => input.directory)
            ? plural(inputs.length, { one: "# élément", other: "# éléments" })
            : plural(inputs.length, { one: "# fichier", other: "# fichiers" })}
        </h1>
        <span {...stylex.props(styles.mono)}>{sizeLabel(total)}</span>
        <div {...stylex.props(styles.badges)}>
          {[...counts].map(([kind, count]) => (
            <Badge key={kind} tone={kind}>
              {count} {FILE_KINDS[kind].label}
            </Badge>
          ))}
        </div>
        {!running && (
          <Button
            variant="ghost"
            size="sm"
            icon="x"
            title={t`Retirer tous les fichiers de la liste (${MOD}⌫)`}
            xstyle={styles.clearAll}
            onClick={onClear}
          >
            {t`Tout effacer`}
          </Button>
        )}
      </div>

      <Table columns={columns}>
        <TableHeader>
          {merge && <TableHeadCell>{t`Page`}</TableHeadCell>}
          <TableHeadCell>{t`Nom`}</TableHeadCell>
          <TableHeadCell align="end">{t`Taille`}</TableHeadCell>
          {showEstimate && <TableHeadCell align="end">{ready ? t`Estimé` : t`Résultat`}</TableHeadCell>}
          <TableHeadCell>
            <span {...stylex.props(styles.srOnly)}>{t`État`}</span>
          </TableHeadCell>
        </TableHeader>
        {grouped ? (
          <>
            {group("files", files.map((input, index) => fileRow(input, index)))}
            {imageGroups.map((item) =>
              group(
                item.key,
                item.inputs.map((input, index) => fileRow(input, index, item.plan, true)),
              ),
            )}
            {group("videos", videos.map((input) => videoRow(input)))}
            {videoGroups.map((item) =>
              group(
                item.key,
                item.inputs.map((input) => videoRow(input, item.plan, true)),
              ),
            )}
          </>
        ) : (
          <TableBody>
            {files.map((input, index) => fileRow(input, index))}
            {videos.map((input) => videoRow(input))}
          </TableBody>
        )}
      </Table>

      {ready && (
        <button type="button" {...stylex.props(styles.addMore, stylex.defaultMarker())} onClick={onAdd}>
          <span {...stylex.props(styles.addMoreSquare)}>
            <Icon name="plus" size={16} />
          </span>
          {t`Ajouter des fichiers`}
          <span {...stylex.props(styles.addMoreAside)}>
            {t`ou glisse-les ici`}
            <Kbd>{MOD}O</Kbd>
          </span>
        </button>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- inspector

type PreviewSize = { estimatedBytes: number; exact: boolean };

function choiceItem(choice: Choice, inputs: Input[], settings: Settings, previewSize: PreviewSize | null): OptionItem<Choice> {
  const plan = planOf(inputs, { ...settings, choice });
  const fromPdf = scenarioOf(inputs) === "single-pdf";
  const estimate = previewSize
    ? `${previewSize.exact ? "" : "≈ "}${sizeLabel(previewSize.estimatedBytes)}`
    : plan.estimate !== null ? `≈ ${sizeLabel(plan.estimate)}` : undefined;
  const pages = settings.pageCount;

  if (choice === "compress") {
    return {
      value: choice,
      label: t`PDF allégé`,
      hint: t`Le même document, en plus léger`,
      leading: <TypeTile kind="pdf" size="sm" icon="compress" />,
      meta: estimate,
    };
  }
  if (choice === "organize") {
    return {
      value: choice,
      label: t`Organiser les pages`,
      hint: t`Garder, retirer, tourner ou séparer des pages`,
      leading: <TypeTile kind="pdf" size="sm" icon="pages" />,
      meta: pages ? plural(pages, { one: "# page", other: "# pages" }) : undefined,
    };
  }
  if (fromPdf) {
    return {
      value: choice,
      label: t`Images ${FORMAT_LABEL[choice]}`,
      hint: pages
        ? plural(pages, { one: "# image, une par page", other: "# images, une par page" })
        : t`Une image par page`,
      leading: <TypeTile kind={choice} size="sm" />,
      meta: estimate,
    };
  }
  const hints: Record<typeof choice, () => string> = {
    webp: () => t`Le plus léger, s’ouvre partout`,
    jpg: () => t`Compatible avec tous les logiciels`,
    png: () => t`Sans perte, plus lourd que tes photos`,
    pdf: () =>
      inputs.some((input) => input.directory)
        ? t`Sélectionne les fichiers un par un pour créer un PDF`
        : inputs.some(isPdf)
          ? t`Tous les fichiers réunis dans un seul PDF`
          : plural(inputs.length, { one: "Un seul document de # page", other: "Un seul document de # pages" }),
  };
  return {
    value: choice,
    label: FORMAT_LABEL[choice],
    hint: hints[choice](),
    hintTone: choice === "png" ? "warning" : "default",
    leading: <TypeTile kind={choice} size="sm" />,
    meta: estimate,
    disabled: isChoiceDisabled(choice, inputs),
  };
}

/** The last row of a group in a mixed selection: leave its files as they are. */
const skipItem = (many: boolean): OptionItem<"skip"> => ({
  value: "skip",
  label: t`Laisser de côté`,
  hint: many ? t`Restent dans la liste, sans conversion` : t`Reste dans la liste, sans conversion`,
  leading: <TypeTile kind="file" size="sm" icon="x" />,
});

function choiceLabel(choice: Choice) {
  if (choice === "compress") return t`PDF allégé`;
  if (choice === "organize") return t`Organiser les pages`;
  return FORMAT_LABEL[choice];
}

function imageGroupTitle(format: Format, count: number) {
  const label = FORMAT_LABEL[format];
  return count > 1 ? t`Images en ${label}` : t`Image en ${label}`;
}

function choiceTile(choice: Choice) {
  if (choice === "compress") return <TypeTile kind="pdf" size="sm" icon="compress" />;
  if (choice === "organize") return <TypeTile kind="pdf" size="sm" icon="pages" />;
  return <TypeTile kind={choice} size="sm" />;
}

function videoTile(choice: VideoChoice) {
  if (choice === "lighter") return <TypeTile kind="mov" size="sm" icon="compress" />;
  if (choice === "webp") return <TypeTile kind="webp" size="sm" icon="loop" />;
  return <TypeTile kind={choice} size="sm" />;
}

function videoGroupTitle(choice: VideoChoice, count: number) {
  const many = count > 1;
  const label = VIDEO_LABEL[choice];
  switch (choice) {
    case "lighter":
      return many ? t`Vidéos allégées` : t`Vidéo allégée`;
    case "audio":
      return many ? t`Son des vidéos` : t`Son de la vidéo`;
    default:
      return many ? t`Vidéos en ${label}` : t`Vidéo en ${label}`;
  }
}

/** One line under a folded group of images or PDF. */
function fileSummary(imageFormat: Format | null, image: ExportImage, estimate: number | null) {
  const parts: string[] = [];
  const { quality, maxSide } = image;
  if (imageFormat === "png" || (imageFormat === "webp" && image.lossless)) parts.push(t`sans perte`);
  else if (imageFormat) parts.push(t`qualité ${quality}`);
  if (imageFormat && maxSide) parts.push(t`${maxSide} px max`);
  if (estimate !== null) parts.push(`≈ ${sizeLabel(estimate)}`);
  return parts.join(" · ");
}

/** A group of a mixed selection whose settings are folded: what it becomes, and a way back in. */
function FoldedGroup({
  tile,
  title,
  summary,
  onOpen,
}: {
  tile: ReactNode;
  title: string;
  summary: string;
  onOpen: () => void;
}) {
  return (
    <button type="button" {...stylex.props(styles.folded)} onClick={onOpen}>
      {tile}
      <span {...stylex.props(styles.foldedText)}>
        <span {...stylex.props(styles.foldedTitle)}>{title}</span>
        {summary && <span {...stylex.props(styles.foldedSummary)}>{summary}</span>}
      </span>
      <span {...stylex.props(styles.foldedAction)}>{t`Changer`}</span>
    </button>
  );
}

function ChoiceSection({
  inputs,
  settings,
  onChoose,
  previewSize,
  batch,
  label: groupLabel,
  count,
  aside,
  onAside,
}: {
  inputs: Input[];
  settings: Settings;
  onChoose: (choice: Choice) => void;
  previewSize: PreviewSize | null;
  batch: boolean;
  /** Mixed selection: the title names the group ("Images en"). */
  label?: string;
  /** Mixed selection: how many files the group holds, next to the title. */
  count?: string;
  /** Mixed selection: whether the group is left aside; undefined offers no such row. */
  aside?: boolean;
  onAside?: (aside: boolean) => void;
}) {
  const scenario = scenarioOf(inputs);
  const label =
    groupLabel ?? (scenario === "single-pdf" ? t`Que faire de ce PDF ?` : batch ? t`Exporter le lot en` : t`Exporter en`);
  const options: OptionItem<Choice | "skip">[] = CHOICES[scenario].map((choice) =>
    choiceItem(choice, inputs, settings, choice === settings.choice && !aside ? previewSize : null),
  );
  if (aside !== undefined) options.push(skipItem(inputs.length > 1 || inputs.some((input) => input.directory)));
  return (
    <Section label={label} aside={count}>
      <OptionList<Choice | "skip">
        aria-label={label}
        value={aside ? "skip" : settings.choice}
        onValueChange={(value) => {
          onAside?.(value === "skip");
          if (value !== "skip") onChoose(value);
        }}
        options={options}
      />
    </Section>
  );
}

function VideoChoiceSection({
  inputs,
  settings,
  infos,
  eco,
  onChoose,
  label: groupLabel,
  count,
  aside,
  onAside,
}: {
  inputs: Input[];
  settings: VideoSettings;
  infos: VideoInfo[];
  eco: boolean;
  onChoose: (choice: VideoChoice) => void;
  label?: string;
  count?: string;
  aside?: boolean;
  onAside?: (aside: boolean) => void;
}) {
  const many = inputs.length > 1;
  const label = groupLabel ?? (many ? t`Que faire de ces vidéos ?` : t`Que faire de cette vidéo ?`);
  const paths = new Set(inputs.map((input) => input.path));
  const own = infos.filter((info) => paths.has(info.path));
  // A GIF of more than a few seconds weighs more than the video it comes from.
  const long = own.some((info) => info.duration > 10);
  const silent = own.length === inputs.length && own.every((info) => !info.hasAudio);
  const options: OptionItem<VideoChoice | "skip">[] = VIDEO_CHOICES.map((choice) => {
    const estimate = videoPlanOf(inputs, { ...settings, choice }, infos, eco, true).estimate;
    const mute = choice === "audio" && silent;
    return {
      value: choice,
      label: VIDEO_LABEL[choice],
      hint: mute ? (many ? t`Ces vidéos n’ont pas de son` : t`Cette vidéo n’a pas de son`) : VIDEO_HINT[choice],
      hintTone: choice === "gif" && long ? "warning" : "default",
      leading: videoTile(choice),
      meta: estimate !== null && !mute ? `≈ ${sizeLabel(estimate)}` : undefined,
      disabled: mute,
    };
  });
  if (aside !== undefined) options.push(skipItem(many));
  return (
    <Section label={label} aside={count}>
      <OptionList<VideoChoice | "skip">
        aria-label={label}
        value={aside ? "skip" : settings.choice}
        onValueChange={(value) => {
          onAside?.(value === "skip");
          if (value !== "skip") onChoose(value);
        }}
        options={options}
      />
    </Section>
  );
}

const PAGE_ACTIONS = (): { value: PageAction; label: string }[] => [
  { value: "keep", label: t({ message: "Extraire", comment: "PDF pages: keep only some pages" }) },
  { value: "remove", label: t({ message: "Supprimer", comment: "PDF pages: remove some pages" }) },
  { value: "split", label: t({ message: "Séparer", comment: "PDF pages: one PDF per page" }) },
];

const ROTATIONS = (): { value: Rotation; label: string }[] => [
  { value: "0", label: t({ message: "Aucune", comment: "No rotation" }) },
  { value: "90", label: "90° ↻" },
  { value: "180", label: "180°" },
  { value: "270", label: "90° ↺" },
];

const SELECTION_FIELD = (): Record<PageAction, { label: string; placeholder: string; description: string }> => ({
  keep: {
    label: t`Pages à garder`,
    placeholder: t`Toutes les pages, ou 3, 1-2`,
    description: t`Dans l’ordre où tu les écris.`,
  },
  remove: { label: t`Pages à retirer`, placeholder: t`Ex. 2, 5-7`, description: t`Les autres pages restent.` },
  split: {
    label: t`Pages à séparer`,
    placeholder: t`Toutes les pages, ou 1, 3-5`,
    description: t`Un PDF par page, dans un dossier.`,
  },
});

function ChoiceSettings({
  plan,
  settings,
  onPreset,
  onLighten,
  onLevel,
  onTarget,
  onPageAction,
  onSelection,
  onRotation,
  onRotationPages,
}: {
  plan: Plan;
  settings: Settings;
  onPreset: (value: Preset) => void;
  onLighten: (value: boolean) => void;
  onLevel: (value: Level) => void;
  onTarget: (value: string) => void;
  onPageAction: (value: PageAction) => void;
  onSelection: (value: string) => void;
  onRotation: (value: Rotation) => void;
  onRotationPages: (value: string) => void;
}) {
  if (plan.format === "webp" || plan.format === "jpg") {
    return (
      <Section label={t`Qualité`}>
        <SegmentedControl
          aria-label={t`Qualité`}
          value={settings.preset}
          onValueChange={onPreset}
          options={(Object.keys(PRESETS) as Preset[]).map((value) => ({ value, label: PRESETS[value].label }))}
        />
        <p {...stylex.props(styles.hint)}>{PRESETS[settings.preset].hint}</p>
      </Section>
    );
  }
  if (plan.kind === "merge") {
    return (
      <SwitchCard
        label={t`Alléger les photos`}
        description={t`Recompresse les images placées dans le PDF.`}
        checked={settings.lighten}
        onCheckedChange={onLighten}
      />
    );
  }
  if (plan.kind === "compress") {
    const targetError = settings.target.trim() ? plan.problem : "";
    return (
      <>
        <Section label={t`Compression`}>
          <SegmentedControl
            aria-label={t`Compression`}
            value={settings.level}
            onValueChange={onLevel}
            options={(Object.keys(LEVELS) as Level[]).map((value) => ({ value, label: LEVELS[value].label }))}
          />
        </Section>
        <TextField
          label={t`Taille maximale (facultatif)`}
          value={settings.target}
          onValueChange={onTarget}
          placeholder={t`Ex. 2`}
          suffix={t({ message: "Mo", comment: "Megabytes, after a number" })}
          inputMode="decimal"
          mono
          description={t`Utile pour un formulaire qui limite la taille des pièces jointes.`}
          error={targetError || null}
        />
      </>
    );
  }
  if (plan.kind === "organize") {
    const field = SELECTION_FIELD()[settings.pageAction];
    return (
      <>
        <Section
          label={t`Pages`}
          aside={
            settings.pageCount
              ? plural(settings.pageCount, { one: "# page au total", other: "# pages au total" })
              : undefined
          }
        >
          <SegmentedControl
            aria-label={t`Action sur les pages`}
            value={settings.pageAction}
            onValueChange={onPageAction}
            options={PAGE_ACTIONS()}
          />
          <TextField
            label={field.label}
            value={settings.selection}
            onValueChange={onSelection}
            placeholder={field.placeholder}
            description={field.description}
            mono
          />
        </Section>
        <Section label={t`Rotation`}>
          <SegmentedControl aria-label={t`Rotation`} value={settings.rotation} onValueChange={onRotation} options={ROTATIONS()} />
          {settings.rotation !== "0" && (
            <TextField
              label={t`Pages à tourner`}
              value={settings.rotationPages}
              onValueChange={onRotationPages}
              placeholder={t`Toutes les pages, ou 1, 3-5`}
              mono
            />
          )}
        </Section>
      </>
    );
  }
  return null;
}

function Destination({ path }: { path: string }) {
  const parent = fileName(dirOf(path));
  return (
    <Tooltip content={path}>
      <span {...stylex.props(styles.destinationText)} tabIndex={0}>
        <span {...stylex.props(styles.folderGlyph)}>
          <Icon name="folder" size={16} />
        </span>
        <span {...stylex.props(styles.truncate)}>
          {parent} / <span {...stylex.props(styles.strong)}>{fileName(path)}</span>
        </span>
      </span>
    </Tooltip>
  );
}

function Estimate({
  before,
  after,
  exact,
  label,
}: {
  before: number;
  /** Null when the size of the result cannot be guessed. */
  after: number | null;
  exact: boolean;
  label: string;
}) {
  if (after === null) return null;
  return (
    <div {...stylex.props(styles.estimate)}>
      <span {...stylex.props(styles.secondary)}>{label}</span>
      <span {...stylex.props(styles.estimateSizes)}>
        {sizeLabel(before)} → <span {...stylex.props(styles.strong)}>{exact ? "" : "≈ "}{sizeLabel(after)}</span>
      </span>
      <span {...stylex.props(styles.delta, after > before && styles.deltaWorse)}>
        {deltaLabel(before, after)}
      </span>
    </div>
  );
}

// ---------------------------------------------------------------- done

function DonePanel({
  title,
  report,
  failures,
  error,
  placed,
  placing,
  sideLabel,
  pickLabel,
  onPlace,
  onReveal,
  onStartOver,
  onDiscard,
}: {
  title: string;
  report: Outcome;
  failures: number;
  error: string;
  /** Null while the files wait in the app. */
  placed: { folder: string; paths: string[] } | null;
  placing: boolean;
  sideLabel: string;
  pickLabel: string;
  onPlace: (where: "side" | "pick") => void;
  onReveal: (path: string) => void;
  onStartOver: () => void;
  /** Starts over and throws away the files not put away. */
  onDiscard: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const size = report.size;
  const saved = size ? size.before - size.after : 0;
  return (
    <div {...stylex.props(styles.done)} role="status">
      <div {...stylex.props(styles.doneHead)}>
        <span {...stylex.props(styles.doneTitle)}>{title}</span>
        {size && size.before > 0 && (
          <>
            <span {...stylex.props(styles.doneDelta)}>{deltaLabel(size.before, size.after)}</span>
            <span {...stylex.props(styles.mono)}>
              {sizeLabel(size.before)} → {sizeLabel(size.after)}
            </span>
            <span {...stylex.props(styles.saved, saved < 0 && styles.savedWorse)}>
              {saved >= 0 ? t`${sizeLabel(saved)} gagnés` : t`${sizeLabel(-saved)} de plus`}
            </span>
          </>
        )}
      </div>

      {size?.targetReached === false && (
        <Callout tone="warning" title={t`Taille maximale non atteinte`}>
          {t`Le PDF a été allégé autant que possible sans rendre les pages illisibles.`}
        </Callout>
      )}
      {failures > 0 && (
        <Callout
          tone="danger"
          title={plural(failures, { one: "# fichier n’a pas été converti", other: "# fichiers n’ont pas été convertis" })}
        >
          {t`La raison est indiquée sur sa ligne. Les autres fichiers sont bien enregistrés.`}
        </Callout>
      )}
      {error && (
        <Callout tone="danger" title={t`Ça n’a pas marché`} role="alert">
          {error}
        </Callout>
      )}

      {placed ? (
        <>
          <div {...stylex.props(styles.destination)}>
            <span {...stylex.props(styles.destinationLead)}>{t({ message: "Dans", comment: "Followed by a folder: In Pictures" })}</span>
            <Destination path={placed.folder} />
          </div>
          <div {...stylex.props(styles.doneActions)}>
            <Button
              variant="primary"
              size="lg"
              fullWidth
              icon="reveal"
              onClick={() => onReveal(placed.paths.length === 1 ? placed.paths[0] : placed.folder)}
            >
              {t`Afficher dans le dossier`}
            </Button>
            <Button size="lg" fullWidth onClick={onStartOver}>
              {t`Nouvelle conversion`}
            </Button>
          </div>
        </>
      ) : (
        <>
          <div {...stylex.props(styles.placeChoices)}>
            <span {...stylex.props(styles.placeLead)}>
              {plural(report.converted, { one: "Où ranger le fichier ?", other: "Où ranger les # fichiers ?" })}
            </span>
            <Button variant="primary" size="lg" fullWidth loading={placing} onClick={() => onPlace("side")}>
              {sideLabel}
            </Button>
            <Button size="lg" fullWidth disabled={placing} onClick={() => onPlace("pick")}>
              {pickLabel}
            </Button>
          </div>
          <div {...stylex.props(styles.doneActions)}>
            {confirming ? (
              <>
                <p {...stylex.props(styles.placeNote)}>
                  {t`Les fichiers convertis seront effacés. Les originaux ne bougent pas.`}
                </p>
                <Button size="lg" fullWidth onClick={onDiscard}>
                  {t`Effacer et recommencer`}
                </Button>
                <Button variant="ghost" size="lg" fullWidth onClick={() => setConfirming(false)}>
                  {t`Garder les fichiers`}
                </Button>
              </>
            ) : (
              <>
                <p {...stylex.props(styles.placeNote)}>{t`Tant qu’ils ne sont pas rangés, les fichiers attendent dans l’app.`}</p>
                <Button variant="ghost" size="lg" fullWidth onClick={() => setConfirming(true)}>
                  {t`Nouvelle conversion`}
                </Button>
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- styles

const styles = stylex.create({
  root: {
    height: "100vh",
    display: "flex",
    flexDirection: "column",
    backgroundColor: color.bg,
  },
  body: { flexGrow: 1, minHeight: 0, display: "flex" },

  list: {
    flexGrow: 1,
    minWidth: 0,
    display: "flex",
    flexDirection: "column",
    overflowY: "auto",
  },
  listHeader: {
    display: "flex",
    alignItems: "center",
    gap: 10,
    paddingTop: 20,
    paddingInline: 24,
    paddingBottom: 12,
  },
  listTitle: { margin: 0, fontSize: 14, fontWeight: 600 },
  /** Pushed to the far end of the header, after the hint when there is one. */
  clearAll: { marginInlineStart: "auto", marginInlineEnd: -6, color: color.textSecondary },
  badges: { display: "flex", gap: 6, flexWrap: "wrap" },
  nameCell: { display: "flex", alignItems: "center", gap: 12, minWidth: 0 },
  nameText: { display: "flex", flexDirection: "column", minWidth: 0 },
  thumbSlot: {
    position: "relative",
    display: "grid",
    placeItems: "center",
    flexShrink: 0,
    width: 40,
    height: 40,
  },
  thumb: {
    width: 40,
    height: 40,
    objectFit: "cover",
    borderRadius: 8,
    backgroundColor: color.bgHover,
    boxShadow: "0 0 0 1px rgba(0, 0, 0, 0.08), 0 1px 2px rgba(0, 0, 0, 0.06)",
  },
  thumbBadge: {
    position: "absolute",
    right: -5,
    bottom: -5,
    display: "grid",
    borderRadius: 6,
    boxShadow: `0 0 0 2px ${color.bg}`,
  },
  name: { fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  meta: {
    fontSize: 12,
    color: color.textSecondary,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  metaError: { color: color.dangerText },
  /** The part of a video kept, in the yellow of the trim handles. */
  trimChip: {
    display: "inline-flex",
    alignItems: "center",
    gap: 4,
    marginInlineStart: 2,
    paddingInline: 6,
    borderRadius: radius.sm,
    backgroundColor: "#fdf3cf",
    color: "#6b5200",
    fontSize: 12,
    whiteSpace: "nowrap",
  },
  trimLine: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    height: 3,
    backgroundColor: "rgba(255, 255, 255, 0.5)",
    pointerEvents: "none",
  },
  trimLineKept: { position: "absolute", top: 0, bottom: 0, backgroundColor: "#f2b705" },
  estimateCell: { display: "inline-flex", alignItems: "baseline", gap: 8, color: color.text },
  rowActions: { display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 2 },
  addMore: {
    flexShrink: 0,
    width: "100%",
    height: 56,
    margin: 0,
    paddingBlock: 0,
    paddingInline: 24,
    display: "flex",
    alignItems: "center",
    gap: 12,
    borderWidth: 0,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: color.borderSubtle,
    backgroundColor: { default: "transparent", ":hover": color.bgHover },
    color: { default: color.textSecondary, ":hover": color.text },
    font: "inherit",
    textAlign: "left",
    cursor: "pointer",
    transitionProperty: "background-color, color",
    transitionDuration: motion.fast,
  },
  addMoreSquare: {
    flexShrink: 0,
    width: 40,
    height: 40,
    display: "grid",
    placeItems: "center",
    borderRadius: radius.lg,
    borderWidth: 1,
    borderStyle: { default: "dashed", [stylex.when.ancestor(":hover")]: "solid" },
    borderColor: color.borderStrong,
    backgroundColor: { default: "transparent", [stylex.when.ancestor(":hover")]: color.bg },
    transitionProperty: "background-color",
    transitionDuration: motion.fast,
  },
  addMoreAside: {
    marginInlineStart: "auto",
    display: "inline-flex",
    alignItems: "center",
    gap: 8,
    fontSize: 12,
    color: color.textMuted,
  },

  inspector: {
    flexShrink: 0,
    width: 360,
    display: "flex",
    flexDirection: "column",
    minHeight: 0,
    backgroundColor: color.bg,
    borderInlineStartWidth: 1,
    borderInlineStartStyle: "solid",
    borderInlineStartColor: color.border,
  },
  settings: {
    flexGrow: 1,
    minHeight: 0,
    overflowY: "auto",
    display: "flex",
    flexDirection: "column",
    gap: 16,
    padding: 20,
    transitionProperty: "opacity",
    transitionDuration: "150ms",
  },
  settingsBusy: { opacity: 0.5, pointerEvents: "none" },
  hint: { margin: 0, fontSize: 12, color: color.textSecondary },
  destination: { display: "flex", alignItems: "center", gap: 8, minWidth: 0 },
  destinationLead: { flexShrink: 0, color: color.textSecondary },
  inspectorEnd: {
    flexShrink: 0,
    display: "flex",
    flexDirection: "column",
    gap: 12,
    paddingTop: 16,
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: color.borderSubtle,
  },
  destinationText: {
    flexGrow: 1,
    minWidth: 0,
    display: "flex",
    alignItems: "center",
    gap: 8,
    color: color.textSecondary,
    borderRadius: radius.xs,
  },
  folderGlyph: { display: "inline-flex", flexShrink: 0, color: fileColor.folderFg },
  footer: {
    flexShrink: 0,
    display: "flex",
    flexDirection: "column",
    gap: 12,
    paddingTop: 16,
    paddingInline: 20,
    paddingBottom: 20,
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: color.border,
  },
  estimate: { display: "flex", alignItems: "baseline", gap: 8 },
  estimateSizes: {
    marginInlineStart: "auto",
    fontFamily: font.mono,
    fontSize: 12,
    color: color.textSecondary,
  },
  delta: { fontFamily: font.mono, fontSize: 12, fontWeight: 500, color: color.success },
  deltaWorse: { color: color.warning },
  problem: { margin: 0, fontSize: 12, color: color.dangerText },

  done: {
    flexGrow: 1,
    display: "flex",
    flexDirection: "column",
    gap: 24,
    paddingTop: 28,
    paddingInline: 20,
    paddingBottom: 20,
  },
  doneHead: { display: "flex", flexDirection: "column", gap: 4 },
  doneTitle: { fontSize: 12, fontWeight: 500, color: color.textSecondary },
  doneDelta: {
    fontSize: 44,
    fontWeight: 600,
    letterSpacing: "-0.04em",
    lineHeight: 1.05,
    fontVariantNumeric: "tabular-nums",
  },
  saved: { fontWeight: 500, color: color.success },
  savedWorse: { color: color.warning },
  placeChoices: { display: "flex", flexDirection: "column", gap: 8 },
  placeLead: { marginBottom: 4, color: color.textSecondary },
  placeNote: { margin: 0, fontSize: 12, color: color.textSecondary },
  doneActions: { marginTop: "auto", display: "flex", flexDirection: "column", gap: 8 },

  emptyRoot: { position: "relative", height: "100vh", padding: 16, display: "flex", backgroundColor: color.bg },
  dropZone: {
    flexGrow: 1,
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    gap: 28,
    textAlign: "center",
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: color.borderDashed,
    borderRadius: radius.xxl,
    backgroundColor: color.bgSubtle,
    transitionProperty: "background-color, border-color",
    transitionDuration: "150ms",
  },
  dropZoneActive: { borderColor: color.text, backgroundColor: color.bg },
  tiles: { display: "flex", paddingTop: 8, paddingBottom: 8 },
  fanTile: {
    position: "relative",
    display: "grid",
    marginLeft: -6,
    borderRadius: 10,
    boxShadow: `0 0 0 2px ${color.bgSubtle}`,
  },
  emptyText: { display: "flex", flexDirection: "column", gap: 8, maxWidth: 420 },
  emptyTitle: { margin: 0, fontSize: 28, fontWeight: 600, letterSpacing: "-0.03em", lineHeight: 1.15 },
  emptySubtitle: { margin: 0, fontSize: 14, color: color.textSecondary },
  emptyActions: { display: "flex", gap: 8 },
  /** The language menu, in the bottom corner of the home screen. */
  language: {
    position: "absolute",
    insetInlineEnd: 32,
    bottom: 28,
    display: "flex",
    alignItems: "center",
    gap: 6,
    color: color.textMuted,
  },
  languageSelect: {
    appearance: "none",
    paddingBlock: 2,
    paddingInline: 4,
    borderWidth: 0,
    borderRadius: radius.xs,
    backgroundColor: { default: "transparent", ":hover": color.bgHover },
    color: { default: color.textMuted, ":hover": color.text },
    font: "inherit",
    fontSize: 12,
    cursor: "pointer",
  },
  privacy: {
    margin: 0,
    display: "flex",
    alignItems: "center",
    gap: 6,
    fontSize: 12,
    color: color.textMuted,
  },

  overlay: {
    position: "fixed",
    inset: 0,
    zIndex: 10,
    padding: 16,
    display: "flex",
    backgroundColor: "rgba(255, 255, 255, 0.82)",
    pointerEvents: "none",
  },
  overlayZone: {
    flexGrow: 1,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: color.text,
    borderRadius: radius.xxl,
    fontSize: 14,
    fontWeight: 500,
  },

  toast: {
    position: "fixed",
    insetInlineStart: "50%",
    bottom: 20,
    zIndex: 11,
    transform: "translateX(-50%)",
    display: "flex",
    alignItems: "center",
    gap: 12,
    paddingBlock: 6,
    paddingInlineStart: 14,
    paddingInlineEnd: 6,
    borderRadius: radius.lg,
    backgroundColor: "#262626",
    color: color.onInverse,
    fontSize: 13,
    boxShadow: "0 0 0 1px #0f0f0f, 0 8px 24px rgba(0, 0, 0, 0.18)",
  },
  toastAction: {
    color: color.onInverse,
    backgroundColor: { default: "transparent", ":hover": "rgba(255, 255, 255, 0.1)", ":active": "rgba(255, 255, 255, 0.14)" },
  },

  // ---- videos, and selections that mix them with images
  videoSlot: {
    position: "relative",
    display: "grid",
    placeItems: "center",
    flexShrink: 0,
    width: 64,
    height: 36,
    borderRadius: 6,
    overflow: "hidden",
    backgroundColor: "#1f1f1f",
    boxShadow: "0 0 0 1px rgba(0, 0, 0, 0.08), 0 1px 2px rgba(0, 0, 0, 0.06)",
  },
  videoThumb: { width: "100%", height: "100%", objectFit: "cover" },
  duration: {
    position: "absolute",
    right: 3,
    bottom: 3,
    paddingInline: 4,
    borderRadius: 4,
    backgroundColor: "rgba(0, 0, 0, 0.72)",
    color: "#ffffff",
    fontFamily: font.mono,
    fontSize: 10,
    lineHeight: "14px",
    fontVariantNumeric: "tabular-nums",
  },
  dimmed: { opacity: 0.45 },
  going: { color: color.text, whiteSpace: "nowrap" },
  waiting: { fontFamily: font.sans, fontSize: 12, color: color.textMuted, whiteSpace: "nowrap" },
  barCell: { position: "relative", height: 0, padding: 0, borderWidth: 0 },
  bar: {
    position: "absolute",
    insetInlineStart: 0,
    bottom: 0,
    height: 2,
    backgroundColor: color.text,
    transitionProperty: "width",
    transitionDuration: "400ms",
    transitionTimingFunction: "linear",
  },
  groupRow: {
    height: 36,
    paddingBlock: 0,
    paddingInline: 24,
    backgroundColor: color.bgSubtle,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: color.borderSubtle,
  },
  groupRowOpen: { backgroundColor: color.bgHover },
  groupRowBody: { display: "flex", alignItems: "center", gap: 8, fontSize: 12 },
  groupRowTitle: { fontWeight: 600 },
  groupToggle: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    height: 28,
    marginInlineStart: -6,
    paddingInline: 6,
    borderWidth: 0,
    borderRadius: radius.md,
    backgroundColor: { default: "transparent", ":hover": color.bgActive },
    color: color.text,
    font: "inherit",
    cursor: "pointer",
    outlineOffset: 1,
  },
  groupChevron: {
    display: "grid",
    color: color.textSecondary,
    transitionProperty: "transform",
    transitionDuration: "120ms",
  },
  groupChevronFolded: { transform: "rotate(-90deg)" },
  groupRowTo: { color: color.textSecondary },
  groupRowAction: { marginInlineStart: "auto", marginInlineEnd: -8, color: color.textSecondary },
  mixNote: { margin: 0, fontSize: 12, color: color.textSecondary },
  /** The open group: no card, a section between two rules. */
  groupCard: {
    display: "flex",
    flexDirection: "column",
    gap: 16,
  },
  groupCardTop: {
    paddingTop: 16,
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: color.borderSubtle,
  },
  groupCardBottom: {
    paddingBottom: 16,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: color.borderSubtle,
  },
  folded: {
    display: "flex",
    alignItems: "center",
    gap: 12,
    width: "100%",
    margin: 0,
    paddingBlock: 12,
    paddingInline: 0,
    borderWidth: 0,
    backgroundColor: "transparent",
    color: color.text,
    font: "inherit",
    textAlign: "start",
    cursor: "pointer",
    transitionProperty: "color",
    transitionDuration: "120ms",
  },
  foldedText: { display: "flex", flexDirection: "column", gap: 1, flexGrow: 1, minWidth: 0 },
  foldedTitle: { fontWeight: 500 },
  foldedSummary: {
    fontSize: 12,
    color: color.textSecondary,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  foldedAction: { flexShrink: 0, fontSize: 12, fontWeight: 500, color: color.textSecondary },
  doneOutputs: { display: "flex", flexDirection: "column", gap: 10 },

  mono: { fontFamily: font.mono, fontSize: 12, color: color.textSecondary },
  secondary: { color: color.textSecondary },
  strong: { color: color.text },
  truncate: { minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  srOnly: {
    position: "absolute",
    width: 1,
    height: 1,
    overflow: "hidden",
    clipPath: "inset(50%)",
    whiteSpace: "nowrap",
  },
});
