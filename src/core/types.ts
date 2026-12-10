/**
 * Soil Probe core data model.
 *
 * Everything in src/core is plain TypeScript with no DOM dependencies, so the
 * same logic can be ported (or transpiled) to an Android/Kotlin application.
 * Concentrations are FINAL ASSAY concentrations (in the measured mixture)
 * unless a field explicitly says otherwise.
 */

/** Reporting basis (unit) for a concentration. Never mixed or converted silently. */
export type ReportingBasis = 'NH4-N' | 'NH4+' | 'KNO3' | 'P';

export const BASIS_LABEL: Record<ReportingBasis, string> = {
  'NH4-N': 'mg/L as NH4-N',
  'NH4+': 'mg/L as NH4+',
  KNO3: 'mg/L as KNO3',
  P: 'mg/L as P',
};

/** What is being measured. Each needs its own matching calibration. */
export type Analyte = 'ammonium' | 'kno3' | 'phosphate';

export const ANALYTE_LABEL: Record<Analyte, string> = {
  ammonium: 'Ammonium',
  kno3: 'KNO₃',
  phosphate: 'Phosphate',
};

/** Units allowed for each analyte. */
export const ANALYTE_BASES: Record<Analyte, ReportingBasis[]> = {
  ammonium: ['NH4-N', 'NH4+'],
  kno3: ['KNO3'],
  phosphate: ['P'],
};

export function analyteForBasis(b: ReportingBasis): Analyte {
  return b === 'KNO3' ? 'kno3' : b === 'P' ? 'phosphate' : 'ammonium';
}

/**
 * liquid: CQDs mixed with the sample in a cuvette (concentration = final assay concentration).
 * paper:  CQD-coated filter-paper pad; a fixed drop of solution is applied and dried
 *         (concentration = solution applied to the paper; no assay dilution).
 */
export type SampleFormat = 'liquid' | 'paper';

export interface PaperInfo {
  paperType: string;
  padSize: string;
  dropVolume: string;
  dryingTime: string;
}

/** A new KNO₃ paper calibration starts with only the 0 ppm control; concentrations are added by the user. */
export const DEFAULT_KNO3_LEVELS = [0];
/** Planned ammonium paper levels for the current run (editable in the app). */
export const DEFAULT_AMMONIUM_PAPER_LEVELS = [0, 10, 20, 30, 40, 300, 600, 800, 1200];
export const PADS_PER_LEVEL = 5;

/** A: mean blue intensity (optionally background-corrected). B: blank-normalised. */
export type ResponseMode = 'mean_blue' | 'blank_normalised';

/** What a single photo-level value represents. */
export type SignalKind = 'blue_uncorrected' | 'blue_bg_corrected' | 'green_uncorrected' | 'green_bg_corrected' | 'blue_control_matched' | 'green_control_matched';

/** Kinds of value a CSV import row may carry. */
export type ValueKind = SignalKind | 'normalised_uncorrected' | 'normalised_bg_corrected';

export const VALUE_KINDS: ValueKind[] = [
  'blue_uncorrected',
  'blue_bg_corrected',
  'green_uncorrected',
  'green_bg_corrected',
  'blue_control_matched',
  'green_control_matched',
  'normalised_uncorrected',
  'normalised_bg_corrected',
];

/** Colour channel measured. Blue by default; green when blue is saturated by the camera. */
export type Channel = 'blue' | 'green';

export interface MethodSettings {
  /** If true, every calibration row and every unknown needs a background ROI. */
  backgroundCorrection: boolean;
  responseMode: ResponseMode;
  /** Channel measured (missing = blue). */
  channel?: Channel;
  /**
   * Control matching: each photo also measures a control paper; the reading is scaled by
   * reference ÷ that photo's control, so exposure changes between photos cancel out.
   * The number is the reference control reading in the chosen channel. Missing/null = off.
   */
  controlRef?: number | null;
}

/** Rectangle in ORIGINAL decoded image pixel coordinates (integers). */
export interface Roi {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface RoiStats {
  pixelCount: number;
  meanR: number;
  meanG: number;
  meanB: number;
  /** Population SD of blue values inside the ROI: spatial variation within one image. */
  sdB: number;
  /** Percentage (0-100) of ROI pixels with blue == 255. */
  clippedBluePct: number;
  /** Green-channel spread and clipping (missing on measurements made before green support). */
  sdG?: number;
  clippedGreenPct?: number;
  roi: Roi;
}

/** Editable heuristic thresholds. NOT validated pass/fail criteria. */
export interface QualityThresholds {
  /** Warn when more than this % of ROI pixels have blue = 255. */
  maxClippedPct: number;
  /** Warn when the ROI has fewer pixels than this. */
  minRoiPixels: number;
  /** Warn when the (corrected) blue signal is below this, in digital units. */
  weakSignal: number;
  /** Refuse blank normalisation when the mean blank signal is below this, in digital units. */
  minBlankSignal: number;
  /** Warn when a concentration level has fewer independent preparations than this. */
  minPrepsPerLevel: number;
}

export const DEFAULT_THRESHOLDS: QualityThresholds = {
  maxClippedPct: 0.5,
  minRoiPixels: 400,
  weakSignal: 10,
  minBlankSignal: 5,
  minPrepsPerLevel: 2,
};

export interface AcquisitionInfo {
  phoneId: string;
  enclosureId: string;
  cqdBatchId: string;
  uvWavelengthNm: string;
  exposureNotes: string;
}

export interface ExclusionEvent {
  at: string;
  action: 'exclude' | 'include';
  reason: string;
}

/** One photograph (or one imported value) with its ROI analysis. */
export interface PhotoMeasurement {
  id: string;
  photoId: string;
  source: 'image' | 'csv' | 'demo';
  /** IndexedDB key of the stored original image, if any. */
  imageKey?: string;
  filename?: string;
  mimeType?: string;
  imageWidth?: number;
  imageHeight?: number;
  roi?: Roi;
  bgRoi?: Roi;
  stats?: RoiStats;
  bgStats?: RoiStats;
  /** Control paper measured in the same photo (control matching). */
  ctrlRoi?: Roi;
  ctrlStats?: RoiStats;
  /** Imported rows: that photo's control reading, same channel and units as the value. */
  importedControlValue?: number;
  /** For csv / demo rows: the already-measured value. */
  importedValue?: number;
  importedValueKind?: ValueKind;
  importedUnits?: string;
  /** Imported rows carrying raw values for both channels (blue and/or green), digital units. */
  importedChannels?: Partial<Record<Channel, number>>;
  createdAt: string;
}

export type StandardRole = 'standard' | 'water_control';

/** A calibration standard photo row. Several rows may share one preparation. */
export interface StandardRow extends PhotoMeasurement {
  standardId: string;
  /** Known FINAL assay concentration in the session reporting basis. */
  concentration: number;
  /** Independent preparation replicate ID. Photos with the same (concentration, prepId) are one assay. */
  prepId: string;
  /** 'standard' at concentration 0 is the reagent blank. 'water_control' is never fitted. */
  role: StandardRole;
  excluded: boolean;
  exclusionHistory: ExclusionEvent[];
  notes: string;
}

export interface EnteredLimits {
  lod?: number;
  loq?: number;
  basis: ReportingBasis;
  source: string;
}

export interface ValidatedRange {
  min: number;
  max: number;
  basis: ReportingBasis;
  source: string;
}

/** Frozen calibration used for unknowns and validation. */
export interface CalibrationSnapshot {
  id: string;
  /** Lab Studio publishing record (status, evidence) for the farmer app. */
  profileMeta?: ProfileMeta;
  sessionId: string;
  sessionName: string;
  isDemo: boolean;
  createdAt: string;
  analyte: Analyte;
  /** Missing on calibrations saved before paper mode existed: treated as liquid. */
  format?: SampleFormat;
  /** Measurement boxes used for the standards (paper), offered for unknowns. */
  roiTemplate?: Roi | null;
  bgRoiTemplate?: Roi | null;
  ctrlRoiTemplate?: Roi | null;
  basis: ReportingBasis;
  method: MethodSettings;
  slope: number;
  intercept: number;
  r2: number;
  residualSd: number | null;
  nPreparations: number;
  nLevels: number;
  fitMin: number;
  fitMax: number;
  testedMin: number;
  testedMax: number;
  /** Mean corrected blank signal used for normalisation (blank_normalised mode only). */
  blankSignal: number | null;
  responseUnits: string;
  acquisition: AcquisitionInfo;
  incubationMin: string;
  matrixNotes: string;
  enteredLimits: EnteredLimits | null;
  provisionalLimits: { lod: number; loq: number; sBlank: number; nBlank: number } | null;
  validatedRange: ValidatedRange | null;
  warnings: string[];
  /** Imported from a profile file rather than fitted here. */
  imported?: boolean;
}

export interface SampleResult {
  ok: boolean;
  /** Paper mode: outside the fitted range, so no numeric estimate is reported. */
  withheld?: 'below' | 'above';
  error?: string;
  signal?: number;
  signalKind?: SignalKind;
  response?: number;
  estimate?: number;
  originalEstimate?: number;
  flags: string[];
  warnings: string[];
}

export interface SampleRecord {
  id: string;
  kind: 'unknown' | 'validation';
  sampleId: string;
  calibrationId: string;
  /** Known final assay concentration (validation only). */
  knownConcentration?: number;
  dilutionFactor: number;
  acquisition: AcquisitionInfo;
  photos: PhotoMeasurement[];
  result: SampleResult;
  /** Blind check: known value entered beforehand and hidden until revealed. */
  blind?: boolean;
  revealed?: boolean;
  /** Known value parsed from a photo filename, shown only after prediction; used solely for scoring. */
  filenameKnown?: number;
  filenameRevealed?: boolean;
  createdAt: string;
  notes: string;
}

export interface ProfileMeta {
  status: 'experimental' | 'checked_standards' | 'reviewed_soil_method';
  stripsPerEstimate: number;
  soilMethod: string;
  dose: { nitrateSelectivity: boolean; soilExtractPerformance: boolean; validatedReportableRange: boolean; extractionConversion: boolean; localCropRecommendation: boolean };
  protocolApproved: boolean;
  readTimeMin: number | null;
  dropVolume: string;
  extraction: string;
}

export interface PrepRecord {
  at: string;
  label: string;
  fromConcentration: number;
  toConcentration: number;
  stockMgL: number;
  addedUl: number;
  finalMl: number;
}

export interface ProtocolRecord {
  name: string;
  version: string;
  cameraLighting: string;
  samplePrep: string;
  readTime: string;
  notes: string;
}

export interface Session {
  id: string;
  kind: 'experimental' | 'demo';
  name: string;
  date: string;
  analyte: Analyte;
  /** Missing on sessions created before paper mode existed: treated as liquid. */
  format?: SampleFormat;
  paper?: PaperInfo;
  /** Paper: concentration levels planned for the run (editable). */
  plannedLevels?: number[];
  /** Reusable measurement box (and optional background box) for aligned photos. */
  roiTemplate?: Roi | null;
  bgRoiTemplate?: Roi | null;
  ctrlRoiTemplate?: Roi | null;
  /** Paper: a straight line is fitted only after the user asks for it. */
  fitRequested?: boolean;
  basis: ReportingBasis;
  acquisition: AcquisitionInfo;
  incubationMin: string;
  matrixNotes: string;
  method: MethodSettings;
  thresholds: QualityThresholds;
  standards: StandardRow[];
  fitRange: { min: number | null; max: number | null };
  enteredLimits: EnteredLimits | null;
  validatedRange: ValidatedRange | null;
  useProvisionalLimits: boolean;
  calibrations: CalibrationSnapshot[];
  samples: SampleRecord[];
  /** Original vial labels by concentration (kept when a preparation record corrects a concentration). */
  levelLabels?: Record<string, string>;
  /** Preparation records applied to levels (history, never silently changed). */
  prepLog?: PrepRecord[];
  /** Protocol and setup record shown in Lab Studio and the judging view. */
  protocol?: ProtocolRecord;
  createdAt: string;
  updatedAt: string;
  schemaVersion: number;
}

export const SCHEMA_VERSION = 1;
