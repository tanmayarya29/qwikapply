// @vitest-environment node
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { connectionsFrom, NoConnectionsError } from './linkedin-export';

const zipOf = async (files: Record<string, string>) => {
  const zip = new JSZip();
  for (const [name, text] of Object.entries(files)) zip.file(name, text);
  return new File([await zip.generateAsync({ type: 'arraybuffer' })], 'LinkedIn.zip');
};

describe('connectionsFrom', () => {
  it('takes only the connections out of the download', async () => {
    const blob = await connectionsFrom(await zipOf({ 'messages.csv': 'private', 'Export/Connections.csv': 'First Name' }));
    expect(await blob.text()).toBe('First Name');
  });
  it('passes a plain file on, and says when a download has no connections', async () => {
    const csv = new File(['First Name'], 'Connections.csv');
    expect(await connectionsFrom(csv)).toBe(csv);
    await expect(connectionsFrom(await zipOf({ 'messages.csv': 'private' }))).rejects.toThrow(NoConnectionsError);
  });
});
