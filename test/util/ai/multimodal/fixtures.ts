/**
 * Fixture generation, determinism verification and loading for the benchmark dataset.
 *
 * Layout of the fixture root:
 *   manifest.json                     generated: dataset version, hashes, rendered facts
 *   cases/<caseId>/screen.png         generated (absent when no screenshot was captured)
 *   cases/<caseId>/page-source.xml    generated (absent when no page source was captured)
 *   cases/<caseId>/log.json           generated: checkpoint expectations and the reported step error
 *   cases/<caseId>/label.json         hand-authored, never generated, never read by analyzers
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { decodePng, encodePng, PngDecodeError } from './png';
import { buildSceneLog, buildSceneXml, computeRenderedFacts, DATASET_ID, DATASET_VERSION, renderScene, RenderedFacts, SCENES, SceneSpec } from './scenes';
import { CaseLabel, CheckpointInput, CheckpointLog } from './types';

export const DEFAULT_FIXTURE_ROOT = path.join('test', 'fixtures', 'multimodal-benchmark');

export const FILES = {
    screenshot: 'screen.png',
    pageSource: 'page-source.xml',
    log: 'log.json',
    label: 'label.json'
} as const;

export const sha256 = (data: Uint8Array | string): string => crypto.createHash('sha256').update(data).digest('hex');

const normalizeNewlines = (value: string): string => value.replace(/\r\n/g, '\n');

export type ManifestCase = {
    caseId: string;
    title: string;
    files: { screenshot: string | null; pageSource: string | null; log: string; label: string };
    sha256: { screenshotPixels: string | null; screenshotFile: string | null; pageSource: string | null; log: string };
    renderedFacts: RenderedFacts;
};

export type Manifest = {
    datasetId: string;
    datasetVersion: string;
    generator: string;
    note: string;
    cases: ManifestCase[];
};

export type CaseArtifacts = {
    scene: SceneSpec;
    png: Buffer | null;
    pixelSha256: string | null;
    xml: string | null;
    log: CheckpointLog;
    logJson: string;
    facts: RenderedFacts;
};

/** Flips bytes inside the first IDAT payload so the chunk CRC no longer matches. */
export const corruptPng = (png: Buffer): Buffer => {
    const copy = Buffer.from(png);
    const idat = copy.indexOf('IDAT', 8, 'ascii');
    if (idat < 0) throw new Error('PNG has no IDAT chunk to corrupt');
    for (let i = 0; i < 4; i += 1) {
        copy[idat + 20 + i] ^= 0xff;
    }
    return copy;
};

export const buildCaseArtifacts = (scene: SceneSpec): CaseArtifacts => {
    const canvas = renderScene(scene);
    let png = canvas ? encodePng(canvas.toImage()) : null;
    if (png && scene.screen.kind === 'corrupt') png = corruptPng(png);
    const log = buildSceneLog(scene);
    return {
        scene,
        png,
        pixelSha256: canvas ? sha256(canvas.data) : null,
        xml: buildSceneXml(scene),
        log,
        logJson: `${JSON.stringify(log, null, 2)}\n`,
        facts: computeRenderedFacts(scene)
    };
};

const manifestCase = (artifacts: CaseArtifacts): ManifestCase => ({
    caseId: artifacts.scene.caseId,
    title: artifacts.scene.title,
    files: {
        screenshot: artifacts.png ? FILES.screenshot : null,
        pageSource: artifacts.xml ? FILES.pageSource : null,
        log: FILES.log,
        label: FILES.label
    },
    sha256: {
        screenshotPixels: artifacts.pixelSha256,
        screenshotFile: artifacts.png ? sha256(artifacts.png) : null,
        pageSource: artifacts.xml ? sha256(artifacts.xml) : null,
        log: sha256(artifacts.logJson)
    },
    renderedFacts: artifacts.facts
});

export const buildManifest = (scenes: readonly SceneSpec[] = SCENES): Manifest => ({
    datasetId: DATASET_ID,
    datasetVersion: DATASET_VERSION,
    generator: 'npm run benchmark:fixtures (test/util/ai/multimodal/scenes.ts + fixtures.ts)',
    note: 'Synthetic data only: generated screenshots, a made-up app package and made-up products. Labels are hand-authored in cases/<caseId>/label.json.',
    cases: scenes.map((scene) => manifestCase(buildCaseArtifacts(scene)))
});

/** Writes generated files. Never touches label.json. Removes stale generated files. */
export const writeFixtures = (root: string = DEFAULT_FIXTURE_ROOT, scenes: readonly SceneSpec[] = SCENES): Manifest => {
    const manifest: Manifest = { ...buildManifest([]), cases: [] };
    for (const scene of scenes) {
        const artifacts = buildCaseArtifacts(scene);
        const dir = path.join(root, 'cases', scene.caseId);
        fs.mkdirSync(dir, { recursive: true });
        const screenshotPath = path.join(dir, FILES.screenshot);
        const xmlPath = path.join(dir, FILES.pageSource);
        if (artifacts.png) fs.writeFileSync(screenshotPath, artifacts.png);
        else fs.rmSync(screenshotPath, { force: true });
        if (artifacts.xml) fs.writeFileSync(xmlPath, artifacts.xml);
        else fs.rmSync(xmlPath, { force: true });
        fs.writeFileSync(path.join(dir, FILES.log), artifacts.logJson);
        manifest.cases.push(manifestCase(artifacts));
    }
    fs.writeFileSync(path.join(root, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    return manifest;
};

export const readManifest = (root: string): Manifest => JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8')) as Manifest;

export type DeterminismMismatch = { caseId: string; field: string; expected: string | null; actual: string | null };

export type DeterminismReport = { checked: number; mismatches: DeterminismMismatch[] };

/**
 * Regenerates every scene in memory and compares it with the committed fixtures. PNG files are
 * compared by decoded pixels (zlib output can differ between Node builds); the corrupt case is
 * compared by file hash and must still fail to decode.
 */
export const verifyFixtures = (root: string = DEFAULT_FIXTURE_ROOT, scenes: readonly SceneSpec[] = SCENES): DeterminismReport => {
    const manifest = readManifest(root);
    const mismatches: DeterminismMismatch[] = [];
    const note = (caseId: string, field: string, expected: string | null, actual: string | null): void => {
        if (expected !== actual) mismatches.push({ caseId, field, expected, actual });
    };

    note('*', 'datasetVersion', DATASET_VERSION, manifest.datasetVersion);
    note('*', 'caseIds', scenes.map((s) => s.caseId).join(','), manifest.cases.map((c) => c.caseId).join(','));

    for (const scene of scenes) {
        const entry = manifest.cases.find((c) => c.caseId === scene.caseId);
        if (!entry) continue;
        const regenerated = buildCaseArtifacts(scene);
        const dir = path.join(root, 'cases', scene.caseId);

        note(scene.caseId, 'screenshotPixels(regenerated)', entry.sha256.screenshotPixels, regenerated.pixelSha256);
        const screenshotPath = path.join(dir, FILES.screenshot);
        const committedPng = fs.existsSync(screenshotPath) ? fs.readFileSync(screenshotPath) : null;
        note(scene.caseId, 'screenshotFile(present)', String(Boolean(entry.files.screenshot)), String(Boolean(committedPng)));
        if (committedPng && scene.screen.kind === 'corrupt') {
            note(scene.caseId, 'screenshotFile(corrupt bytes)', entry.sha256.screenshotFile, sha256(committedPng));
            let decodeError = 'decoded';
            try {
                decodePng(committedPng);
            } catch (error) {
                decodeError = error instanceof PngDecodeError ? 'PngDecodeError' : 'other error';
            }
            note(scene.caseId, 'screenshotFile(decode)', 'PngDecodeError', decodeError);
        } else if (committedPng) {
            note(scene.caseId, 'screenshotPixels(committed)', entry.sha256.screenshotPixels, sha256(decodePng(committedPng).data));
        }

        const xmlPath = path.join(dir, FILES.pageSource);
        const committedXml = fs.existsSync(xmlPath) ? normalizeNewlines(fs.readFileSync(xmlPath, 'utf8')) : null;
        note(scene.caseId, 'pageSource(regenerated)', entry.sha256.pageSource, regenerated.xml ? sha256(regenerated.xml) : null);
        note(scene.caseId, 'pageSource(committed)', entry.sha256.pageSource, committedXml ? sha256(committedXml) : null);

        const committedLog = normalizeNewlines(fs.readFileSync(path.join(dir, FILES.log), 'utf8'));
        note(scene.caseId, 'log(regenerated)', entry.sha256.log, sha256(regenerated.logJson));
        note(scene.caseId, 'log(committed)', entry.sha256.log, sha256(committedLog));
        note(scene.caseId, 'renderedFacts', JSON.stringify(entry.renderedFacts), JSON.stringify(regenerated.facts));
    }

    return { checked: scenes.length, mismatches };
};

// ---------------------------------------------------------------------------------------------
// Loading. Inputs and labels are loaded by separate functions; only inputs reach the analyzer.
// ---------------------------------------------------------------------------------------------

/** The only keys an analyzer input may have. The case id is deliberately not one of them. */
export const INPUT_KEYS = ['pageSourceXml', 'screenshotPng', 'log'] as const;
/** The only keys a checkpoint log may have (what a test run reports, nothing from the label). */
export const LOG_KEYS = ['checkpoint', 'expected', 'steps', 'stepError'] as const;

const deepFreeze = <T>(value: T): T => {
    if (value && typeof value === 'object' && !Buffer.isBuffer(value)) {
        Object.values(value as Record<string, unknown>).forEach(deepFreeze);
        Object.freeze(value);
    }
    return value;
};

/** Loads the analyzer input of one case. caseId is used for error messages only. */
export const loadCheckpointInput = (caseDir: string, caseId: string): CheckpointInput => {
    const read = (file: string): Buffer | null => {
        const full = path.join(caseDir, file);
        return fs.existsSync(full) ? fs.readFileSync(full) : null;
    };
    const xml = read(FILES.pageSource);
    const log = read(FILES.log);
    if (!log) throw new Error(`${caseId}: ${FILES.log} is required`);
    return deepFreeze({
        pageSourceXml: xml ? normalizeNewlines(xml.toString('utf8')) : null,
        screenshotPng: read(FILES.screenshot),
        log: JSON.parse(log.toString('utf8')) as CheckpointLog
    });
};

export const loadLabel = (labelPath: string): CaseLabel => JSON.parse(fs.readFileSync(labelPath, 'utf8')) as CaseLabel;

export type LoadedCase = {
    caseId: string;
    input: CheckpointInput;
    label: CaseLabel;
    labelSource: string;
    manifest: ManifestCase;
};

export const loadCases = (root: string = DEFAULT_FIXTURE_ROOT, labelOverrides: Record<string, string> = {}): LoadedCase[] => {
    const manifest = readManifest(root);
    return manifest.cases.map((entry) => {
        const caseDir = path.join(root, 'cases', entry.caseId);
        const labelPath = labelOverrides[entry.caseId] ?? path.join(caseDir, FILES.label);
        return {
            caseId: entry.caseId,
            input: loadCheckpointInput(caseDir, entry.caseId),
            label: loadLabel(labelPath),
            labelSource: labelPath.replace(/\\/g, '/'),
            manifest: entry
        };
    });
};
