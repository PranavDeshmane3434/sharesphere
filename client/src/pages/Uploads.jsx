import { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import api from '../api/client';
import { useAuth } from '../context/AuthContext';
import ResourceCard from '../components/ResourceCard';
import { formatDate } from '../constants';
import { downloadResourceFile, getDownloadErrorMessage } from '../utils/downloadResource';

const STATUS_META = {
  ACTIVE: { label: 'Active', className: 'status-active' },
  HIDDEN: { label: 'Hidden', className: 'status-pending' },
  REMOVED: { label: 'Removed', className: 'status-action' },
};

export default function Uploads() {
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [limit] = useState(10);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [downloadingId, setDownloadingId] = useState(null);
  const [downloadError, setDownloadError] = useState('');

  const { refreshUser } = useAuth();

  const fetchUploads = useCallback(async () => {
    setError('');
    try {
      const { data } = await api.get('/resources/uploads', { params: { page, limit } });
      if (data.results.length === 0 && page > 1) {
        setPage(page - 1);
        return;
      }
      setItems(data.results);
      setTotal(data.total);
    } catch (err) {
      setError(err.response?.data?.error?.message || 'Failed to load your uploads');
    } finally {
      setLoading(false);
    }
  }, [page, limit]);

  useEffect(() => {
    fetchUploads();
  }, [fetchUploads]);

  async function handleDownload(resource) {
    setDownloadError('');
    setDownloadingId(resource.id);
    try {
      await downloadResourceFile(resource.id, resource.title);
      await refreshUser();
      await fetchUploads();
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
        <h2 style={{ margin: 0 }}>My uploads</h2>
        <Link to="/upload" className="btn btn-primary">
          Upload new
        </Link>
      </div>

      {loading && <p className="loading-text">Loading...</p>}
      {error && <p className="error-text">{error}</p>}
      {downloadError && <p className="error-text">{downloadError}</p>}

      {!loading && items.length === 0 && (
        <p className="empty-state">
          You haven't uploaded anything yet. <Link to="/upload">Upload a resource</Link> to earn 5 credits.
        </p>
      )}

      <ul className="item-list">
        {items.map((r) => {
          const isActive = r.status === 'ACTIVE';
          const statusInfo = STATUS_META[r.status] || { label: r.status, className: 'status-dismissed' };
          const metaNote = isActive
            ? `Uploaded ${formatDate(r.created_at)} · ${r.download_count} ${r.download_count === 1 ? 'download' : 'downloads'}`
            : `Uploaded ${formatDate(r.created_at)} · ${r.status === 'HIDDEN' ? 'Hidden by moderation' : 'Removed by moderation'}`;

          return (
            <ResourceCard
              key={r.id}
              resource={r}
              compact
              linkable={isActive}
              titleRight={
                <span className={`status-pill ${statusInfo.className}`}>{statusInfo.label}</span>
              }
              metaNote={metaNote}
              actions={
                isActive ? (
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
                ) : null
              }
            />
          );
        })}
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
