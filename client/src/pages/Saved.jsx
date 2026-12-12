import { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import api from '../api/client';
import ResourceCard from '../components/ResourceCard';
import { formatDate } from '../constants';

export default function Saved() {
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [limit] = useState(10);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [removingId, setRemovingId] = useState(null);

  const fetchSaved = useCallback(async () => {
    setError('');
    try {
      const { data } = await api.get('/resources/saved', { params: { page, limit } });
      // Removed the last item on this page: step back one page
      if (data.results.length === 0 && page > 1) {
        setPage(page - 1);
        return;
      }
      setItems(data.results);
      setTotal(data.total);
    } catch (err) {
      setError(err.response?.data?.error?.message || 'Failed to load saved resources');
    } finally {
      setLoading(false);
    }
  }, [page, limit]);

  useEffect(() => { fetchSaved(); }, [fetchSaved]);

  async function handleRemove(resourceId) {
    setError('');
    setRemovingId(resourceId);
    try {
      await api.delete(`/resources/${resourceId}/save`);
      await fetchSaved();
    } catch (err) {
      setError(err.response?.data?.error?.message || 'Could not remove this resource');
    } finally {
      setRemovingId(null);
    }
  }

  const totalPages = Math.max(1, Math.ceil(total / limit));

  return (
    <div>
      <div className="browse-header">
        <h2 style={{ margin: 0 }}>Saved resources</h2>
      </div>

      {loading && <p className="loading-text">Loading...</p>}
      {error && <p className="error-text">{error}</p>}

      {!loading && items.length === 0 && (
        <p className="empty-state">
          You haven't saved anything yet. Use Save on a resource in{' '}
          <Link to="/browse">Browse</Link> and it will show up here.
        </p>
      )}

      <ul className="item-list">
        {items.map((r) => (
          <ResourceCard
            key={r.id}
            resource={r}
            metaNote={`Saved ${formatDate(r.saved_at)}`}
            actions={
              <>
                <Link to={`/resources/${r.id}`} className="btn btn-primary">
                  View details
                </Link>
                <button
                  className="btn"
                  onClick={() => handleRemove(r.id)}
                  disabled={removingId === r.id}
                >
                  {removingId === r.id ? 'Removing...' : 'Remove'}
                </button>
              </>
            }
          />
        ))}
      </ul>

      {total > limit && (
        <div className="pagination">
          <button className="btn" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>Previous</button>
          <span>Page {page} of {totalPages} ({total} total)</span>
          <button className="btn" disabled={page >= totalPages} onClick={() => setPage(p => p + 1)}>Next</button>
        </div>
      )}
    </div>
  );
}