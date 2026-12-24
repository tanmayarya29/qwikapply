import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { devices } = vi.hoisted(() => ({ devices: vi.fn() }));
vi.mock('@/lib/api', async (original) => {
  const real = await original<typeof import('@/lib/api')>();
  return {
    ...real,
    api: { ...real.api, easyApply: { ...real.api.easyApply, get: vi.fn(async () => ({ enabled: false })) } },
    optionalApi: { ...real.optionalApi, extension: { ...real.optionalApi.extension, devices } },
  };
});
vi.mock('./connections-upload', () => ({ ConnectionsUpload: () => null, useConnectionsSummary: () => ({ data: { people: 0 } }) }));
import { LinkedInConnection } from './linkedin-connection';

const show = () => render(<QueryClientProvider client={new QueryClient()}><LinkedInConnection /></QueryClientProvider>);
const device = (linkedinState: string | null) => [{ id: 'd1', name: 'Chrome', lastSeenAt: null, linkedinState, linkedinCheckedAt: linkedinState && new Date().toISOString() }];

describe('LinkedIn on the Connections page', () => {
  beforeEach(() => devices.mockReset());

  it('gives every step in order while the browser is linked but LinkedIn is not', async () => {
    devices.mockResolvedValue(device(null));
    show();
    expect(await screen.findByText('Not connected')).toBeTruthy();
    const steps = screen.getAllByRole('listitem').map((li) => li.textContent);
    expect(steps).toHaveLength(4);
    expect(steps[1]).toContain('Finish update');
    expect(steps[2]).toContain('Connect LinkedIn');
    expect(screen.getByText('chrome://extensions')).toBeTruthy();
  });

  it('asks to link the extension first, and drops the steps once connected', async () => {
    devices.mockResolvedValue([]);
    const first = show();
    expect(await screen.findByText('Needs the extension')).toBeTruthy();
    first.unmount();
    devices.mockResolvedValue(device('signed_in'));
    show();
    expect(await screen.findByText('Connected')).toBeTruthy();
    expect(screen.queryAllByRole('listitem')).toHaveLength(0);
  });
});
