import { describe, it, expect, afterEach } from 'vitest';
import { getMaxToolSteps, getStreamInactivityMs, isPreviewAllowCdns } from '../../config/limits.js';

describe('getMaxToolSteps', () => {
  const original = process.env.MAX_TOOL_STEPS;

  afterEach(() => {
    if (original === undefined) {
      delete process.env.MAX_TOOL_STEPS;
    } else {
      process.env.MAX_TOOL_STEPS = original;
    }
  });

  it('returns 12 by default when unset or blank', () => {
    delete process.env.MAX_TOOL_STEPS;
    expect(getMaxToolSteps()).toBe(12);

    process.env.MAX_TOOL_STEPS = '   ';
    expect(getMaxToolSteps()).toBe(12);
  });

  it('returns the configured value within the valid range', () => {
    process.env.MAX_TOOL_STEPS = '1';
    expect(getMaxToolSteps()).toBe(1);

    process.env.MAX_TOOL_STEPS = '25';
    expect(getMaxToolSteps()).toBe(25);

    process.env.MAX_TOOL_STEPS = '50';
    expect(getMaxToolSteps()).toBe(50);
  });

  it('falls back to 12 for non-integer or out-of-range values', () => {
    for (const value of ['0', '-5', '51', '1.5', 'abc', 'Infinity']) {
      process.env.MAX_TOOL_STEPS = value;
      expect(getMaxToolSteps()).toBe(12);
    }
  });
});

describe('getStreamInactivityMs', () => {
  const original = process.env.STREAM_INACTIVITY_MS;

  afterEach(() => {
    if (original === undefined) {
      delete process.env.STREAM_INACTIVITY_MS;
    } else {
      process.env.STREAM_INACTIVITY_MS = original;
    }
  });

  it('returns 120000 by default when unset or blank', () => {
    delete process.env.STREAM_INACTIVITY_MS;
    expect(getStreamInactivityMs()).toBe(120_000);

    process.env.STREAM_INACTIVITY_MS = '   ';
    expect(getStreamInactivityMs()).toBe(120_000);
  });

  it('returns the configured value within the valid range', () => {
    process.env.STREAM_INACTIVITY_MS = '10000';
    expect(getStreamInactivityMs()).toBe(10_000);

    process.env.STREAM_INACTIVITY_MS = '120000';
    expect(getStreamInactivityMs()).toBe(120_000);

    process.env.STREAM_INACTIVITY_MS = '600000';
    expect(getStreamInactivityMs()).toBe(600_000);
  });

  it('falls back to 120000 for non-integer or out-of-range values', () => {
    for (const value of ['9999', '600001', '0', '-1', '1.5', 'abc', 'Infinity']) {
      process.env.STREAM_INACTIVITY_MS = value;
      expect(getStreamInactivityMs()).toBe(120_000);
    }
  });
});

describe('isPreviewAllowCdns', () => {
  const original = process.env.PREVIEW_ALLOW_CDNS;

  afterEach(() => {
    if (original === undefined) {
      delete process.env.PREVIEW_ALLOW_CDNS;
    } else {
      process.env.PREVIEW_ALLOW_CDNS = original;
    }
  });

  it('returns true by default when unset or empty', () => {
    delete process.env.PREVIEW_ALLOW_CDNS;
    expect(isPreviewAllowCdns()).toBe(true);

    process.env.PREVIEW_ALLOW_CDNS = '';
    expect(isPreviewAllowCdns()).toBe(true);
  });

  it('returns true for truthy values', () => {
    for (const value of ['true', 'TRUE', '1', 'yes', ' true ']) {
      process.env.PREVIEW_ALLOW_CDNS = value;
      expect(isPreviewAllowCdns()).toBe(true);
    }
  });

  it('returns false only for false or 0', () => {
    for (const value of ['false', 'FALSE', ' FALSE ', '0']) {
      process.env.PREVIEW_ALLOW_CDNS = value;
      expect(isPreviewAllowCdns()).toBe(false);
    }
  });
});
