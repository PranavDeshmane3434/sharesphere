import api from '../api/client';

export async function downloadResourceFile(resourceId, fallbackTitle = 'download') {
  const { data } = await api.post(`/resources/${resourceId}/download`);

  const fileResponse = await fetch(data.downloadUrl);
  if (!fileResponse.ok) {
    throw new Error('Failed to fetch file from storage');
  }

  const blob = await fileResponse.blob();
  const blobUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');

  link.href = blobUrl;
  link.download = data.title || fallbackTitle;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  URL.revokeObjectURL(blobUrl);
  return data;
}

export function getDownloadErrorMessage(err) {
  if (err.response?.status === 402) {
    return 'Not enough credits to download this resource.';
  }
  if (err.response?.status === 404) {
    return 'This resource is no longer available.';
  }
  return err.response?.data?.error?.message || err.message || 'Download failed';
}
