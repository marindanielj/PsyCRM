import type { App } from 'aws-cdk-lib'

/** Everything that differs between deployments, read from `cdk.json` context or `-c key=value`. */
export interface Settings {
  region: string
  /** Emails that receive alarms and budget alerts (the therapist and the technical admin). */
  alertEmails: string[]
  /** GitHub repository allowed to deploy (OIDC), as owner/name. */
  githubRepo: string
  /**
   * Numeric ids of the repository owner and of the repository. GitHub now puts them in the OIDC
   * `sub` claim (repo:<owner>@<ownerId>/<repo>@<repoId>:environment:<env>). Both id forms and the
   * classic name form are accepted. Find the ids in the deploy workflow's "OIDC claims" step.
   */
  githubOwnerId: string
  githubRepoId: string
  /** GitHub environment whose jobs may assume the deploy role. */
  githubEnvironment: string
  /** Turn on GuardDuty (decision #4 in INFRA_AWS.md, off until decided). */
  enableGuardDuty: boolean
  /** ECR image tag the app and migration tasks run. */
  imageTag: string
  /** 0 until the first image is pushed; then 1. */
  desiredCount: number
  /** A name delegated to Route 53 for the app and its email, e.g. app.dramaritzamartinez.com. */
  domainName?: string
  /** Second phase: request the certificate, once the registrar delegates `domainName` to the zone. */
  enableCertificate: boolean
  /** https:// address of the app (needs a domain). Required to synthesize PsycrmApp. */
  publicBaseUrl?: string
  /** ACM certificate for the ALB's 443 listener. Required with publicBaseUrl. */
  certificateArn?: string
  /** Verified SES sender, e.g. no-reply@example.com. The task role may send only as this address. */
  sesFromAddress?: string
  sesConfigurationSet?: string
  /**
   * Built-in video sessions (Amazon Chime SDK, under the account's BAA). Off until chosen on purpose: when on, the
   * task role may create and end video meetings and the app is told which region to use (CHIME_REGION).
   */
  enableVideo: boolean
  /**
   * Claude on Amazon Bedrock (under the account's BAA). Off until chosen on purpose, and only after the account's Bedrock
   * data retention is `none` (docs/psycrm/INFRA_AWS.md): when on, the task role may call that one model and the app turns
   * on the `ai_bedrock` integration.
   */
  enableAi: boolean
  /** The model the task role may call, as a US inference profile id. Must match the app's BEDROCK_MODEL. */
  aiModel: string
  /** The microphone in "Draft with AI" (Amazon Transcribe). Needs enableAi and the organization's AI services opt-out. */
  enableDictation: boolean
}

const str = (app: App, k: string): string | undefined => {
  const v = app.node.tryGetContext(k)
  return typeof v === 'string' && v.trim() ? v.trim() : undefined
}
const bool = (app: App, k: string, d: boolean): boolean => {
  const v = app.node.tryGetContext(k)
  return v === undefined ? d : v === true || v === 'true'
}
const num = (app: App, k: string, d: number): number => {
  const v = Number(app.node.tryGetContext(k))
  return Number.isFinite(v) && app.node.tryGetContext(k) !== undefined ? v : d
}

export function readSettings(app: App): Settings {
  const emails = str(app, 'alertEmails')
  return {
    region: 'us-east-1',
    alertEmails: emails ? emails.split(',').map((e) => e.trim()).filter(Boolean) : [],
    githubRepo: str(app, 'githubRepo') ?? 'marindanielj/PsyCRM',
    githubOwnerId: str(app, 'githubOwnerId') ?? '304752011',
    githubRepoId: str(app, 'githubRepoId') ?? '1447179066',
    githubEnvironment: str(app, 'githubEnvironment') ?? 'production',
    enableGuardDuty: bool(app, 'enableGuardDuty', false),
    imageTag: str(app, 'imageTag') ?? 'bootstrap',
    desiredCount: num(app, 'desiredCount', 0),
    domainName: str(app, 'domainName'),
    enableCertificate: bool(app, 'enableCertificate', false),
    publicBaseUrl: str(app, 'publicBaseUrl'),
    certificateArn: str(app, 'certificateArn'),
    sesFromAddress: str(app, 'sesFromAddress'),
    sesConfigurationSet: str(app, 'sesConfigurationSet'),
    enableVideo: bool(app, 'enableVideo', false),
    enableAi: bool(app, 'enableAi', false),
    enableDictation: bool(app, 'enableDictation', false),
    aiModel: str(app, 'aiModel') ?? 'us.anthropic.claude-sonnet-5-6',
  }
}

/** Fixed names. The deploy role refers to them by ARN, so they must not drift. */
export const NAMES = {
  cluster: 'psycrm',
  service: 'psycrm-app',
  repo: 'psycrm-app',
  logGroup: '/psycrm/app',
  appFamily: 'psycrm-app',
  migrateFamily: 'psycrm-migrate',
  bootstrapFamily: 'psycrm-bootstrap',
  seedFamily: 'psycrm-seed',
  execRole: 'psycrm-task-execution',
  taskRole: 'psycrm-task',
  migrateExecRole: 'psycrm-migrate-execution',
  migrateTaskRole: 'psycrm-migrate-task',
  bootstrapExecRole: 'psycrm-bootstrap-execution',
  seedExecRole: 'psycrm-seed-execution',
  deployRole: 'psycrm-github-deploy',
  keyAlias: 'alias/psycrm-data',
  topic: 'psycrm-alerts',
} as const
