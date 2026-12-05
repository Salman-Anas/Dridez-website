import React from 'react';
import { Link } from 'react-router-dom';
import { Lock } from 'lucide-react';
import { useCan, useIsAdmin } from '../utils/adminAuthContext';
import { areaLabel, type Area } from '../utils/employeeSchema';

/**
 * Shows a page only to someone allowed in: an admin, or an employee whose
 * record lists `area`. `adminOnly` pages are for admins alone. Everyone else
 * gets a short explanation instead of a page whose every read would fail.
 */
export const RequireArea: React.FC<{ area?: Area; adminOnly?: boolean; children: React.ReactNode }> = ({
  area, adminOnly = false, children,
}) => {
  const can = useCan();
  const isAdmin = useIsAdmin();
  const allowed = adminOnly ? isAdmin : !area || can(area);
  if (allowed) return <>{children}</>;

  return (
    <div className="no-access">
      <Lock size={34} />
      <h2>Not part of your access</h2>
      <p>
        {adminOnly
          ? 'Only admins can open this page.'
          : `Your account doesn't include ${area ? areaLabel(area) : 'this page'}. Ask an admin to add it on the Employees page.`}
      </p>
      <Link to="/" className="btn-secondary">Back to the dashboard</Link>
    </div>
  );
};
