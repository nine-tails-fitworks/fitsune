// Before every run, so that the browser tests never see a stale build.
export { buildApp as default } from '../server/global-setup.ts';
