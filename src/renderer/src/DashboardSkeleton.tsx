export function DashboardSkeleton({label, rows = 1}: {label: string; rows?: number}) {
    return <div className="dashboard-skeleton" role="status" aria-label={label}>
        {Array.from({length: rows}, (_, index) => <span key={index}/>)}
    </div>
}
