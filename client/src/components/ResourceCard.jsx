import { Link } from 'react-router-dom';
import { StarsDisplay } from './Stars';
import { CATEGORY_LABEL, formatSize } from '../constants';

export default function ResourceCard({
  resource,
  linkable = true,
  compact = false,
  showDescription = false,
  titleRight = null,
  metaNote = null,
  actions = null,
  children = null,
}) {
  const academicLine = compact
    ? null
    : [
        resource.subject,
        resource.semester && `Semester ${resource.semester}`,
        resource.unit && `Unit ${resource.unit}`,
        resource.academic_year,
      ]
        .filter(Boolean)
        .join(' · ');

  const fileLine = [
    compact && resource.subject,
    resource.category && CATEGORY_LABEL[resource.category],
    resource.type,
    formatSize(resource.size_bytes),
  ]
    .filter(Boolean)
    .join(' · ');

  const ratingCount = Number(resource.rating_count) || 0;
  const ratingAverage = Number(resource.rating_avg) || 0;

  return (
    <li className="item-row">
      <div className="item-title-row">
        {linkable ? (
          <Link to={`/resources/${resource.id}`} className="item-title-link">
            {resource.title}
          </Link>
        ) : (
          <span className="item-title">{resource.title}</span>
        )}
        {titleRight && <div className="title-actions">{titleRight}</div>}
      </div>

      {academicLine && <p className="item-meta">{academicLine}</p>}
      <p className="item-meta">{fileLine}</p>

      {!compact && (
        <>
          <p className="item-stats">
            {resource.like_count} likes · {resource.download_count} downloads
          </p>
          <p className="item-stats item-rating">
            {ratingCount > 0 ? (
              <>
                <StarsDisplay value={ratingAverage} />
                <span>
                  {ratingAverage.toFixed(1)} · {ratingCount}{' '}
                  {ratingCount === 1 ? 'rating' : 'ratings'}
                </span>
              </>
            ) : (
              <span>No ratings yet</span>
            )}
          </p>
        </>
      )}

      {showDescription && resource.description && (
        <p className="item-desc">{resource.description}</p>
      )}

      {metaNote && <p className="saved-meta">{metaNote}</p>}

      {actions && <div className="item-actions">{actions}</div>}
      {children}
    </li>
  );
}
