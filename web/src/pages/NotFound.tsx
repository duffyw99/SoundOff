import { Link } from 'react-router-dom';
import { usePageTitle } from '../title';

export function NotFound() {
  usePageTitle('Not found');
  return (
    <div className="stack">
      <h1>Page not found</h1>
      <p>That page does not exist.</p>
      <Link to="/">Back to home</Link>
    </div>
  );
}
