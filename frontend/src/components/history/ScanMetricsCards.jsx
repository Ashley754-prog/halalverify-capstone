import { Layers, CheckCircle2, AlertTriangle, Info, XCircle } from 'lucide-react';
import KpiCard from '../ui/KpiCard';

export const ScanMetricsCards = ({ stats }) => {
    return (
        <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-2.5 sm:gap-3.5">
            <KpiCard
                title="Total Scans"
                value={stats.total}
                icon={<Layers />}
                color="blue"
                subtitle="Recorded scan events"
            />
            <KpiCard
                title="Passed"
                value={stats.halal}
                icon={<CheckCircle2 />}
                color="emerald"
                subtitle="Safe labels & valid certs"
            />
            <KpiCard
                title="Doubtful Scans"
                value={stats.doubtful}
                icon={<AlertTriangle />}
                color="amber"
                subtitle="Needs ingredient check"
            />
            <KpiCard
                title="Unverified"
                value={stats.unverified || 0}
                icon={<Info />}
                color="gray"
                subtitle="Incomplete scan photo"
            />
            <KpiCard
                title="Flagged"
                value={stats.prohibited}
                icon={<XCircle />}
                color="rose"
                subtitle="Haram or expired items"
            />
        </div>
    );
};

export default ScanMetricsCards;
