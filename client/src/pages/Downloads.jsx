import { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import api from '../api/client';
import { useAuth } from '../context/AuthContext';
import ResourceCard from '../components/ResourceCard';
import { formatDate } from '../constants';
import { downloadResourceFile, getDownloadErrorMessage } from '../utils/downloadResource';

export default function Downloads() {
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [limit] = useState(10);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [downloadingId, setDownloadingId] = useState(null);
  const [downloadError, setDownloadError] = useState('');

  const { refreshUser } = useAuth();

  const fetchDownloads = useCallback(async () => {
    setError('');
    try {
      const { data } = await api.get('/resources/downloads', { params: { page, limit } });
      if (data.results.length === 0 && page > 1) {
        setPage(page - 1);
        return;
      }
      setItems(data.results);
      setTotal(data.total);
    } catch (err) {
      setError(err.response?.data?.error?.message || 'Failed to load your downloads');
    } finally {
      setLoading(false);
    }
  }, [page, limit]);

  useEffect(() => {
    fetchDownloads();
  }, [fetchDownloads]);

  async function handleDownload(resource) {
    setDownloadError('');
    setDownloadingId(resource.id);
    try {
      await downloadResourceFile(resource.id, resource.title);
      await refreshUser();
      await fetchDownloads();
    } catch (err) {
      setDownloadError(getDownloadErrorMessage(err));
    } finally {
      setDownloadingId(null);
    }
  }

  const totalPages = Math.max(1, Math.ceil(total / limit));

  return (
    <div>
      <div className="browse-header">
        <h2 style={{ margin: 0 }}>My downloads</h2>
      </div>

      {loading && <p className="loading-text">Loading...</p>}
      {error && <p className="error-text">{error}</p>}
      {downloadError && <p className="error-text">{downloadError}</p>}

      {!loading && items.length === 0 && (
        <p className="empty-state">
          You haven't downloaded anything yet. Explore <Link to="/browse">Browse</Link> to find study materials.
        </p>
      )}

      <ul className="item-list">
        {items.map((r) => (
          <ResourceCard
            key={r.id}
            resource={r}
            compact
            metaNote={`Downloaded ${formatDate(r.downloaded_at)}`}
            actions={
              <>
                <Link to={`/resources/${r.id}`} className="btn">
                  View details
                </Link>
                <button
                  className="btn btn-primary"
                  style={{ marginLeft: 'auto' }}
                  onClick={() => handleDownload(r)}
                  disabled={downloadingId === r.id}
                >
                  {downloadingId === r.id ? 'Downloading...' : 'Download — free'}
                </button>
              </>
            }
          />
        ))}
      </ul>

      {total > limit && (
        <div className="pagination">
          <button className="btn" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
            Previous
          </button>
          <span>
            Page {page} of {totalPages} ({total} total)
          </span>
          <button className="btn" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>
            Next
          </button>
        </div>
      )}
    </div>
  );
}
