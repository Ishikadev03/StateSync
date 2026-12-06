export const DATASETS = {
  revenue: {
    label: 'Monthly Revenue ($k)',
    color: '#6366f1',
    unit: '$k',
    points: [
      { name: 'Jan', value: 42 },
      { name: 'Feb', value: 51 },
      { name: 'Mar', value: 48 },
      { name: 'Apr', value: 64 },
      { name: 'May', value: 72 },
      { name: 'Jun', value: 85 },
    ],
  },
  users: {
    label: 'Active Users',
    color: '#10b981',
    unit: 'users',
    points: [
      { name: 'Jan', value: 1200 },
      { name: 'Feb', value: 1450 },
      { name: 'Mar', value: 1620 },
      { name: 'Apr', value: 1890 },
      { name: 'May', value: 2150 },
      { name: 'Jun', value: 2480 },
    ],
  },
  conversion: {
    label: 'Conversion Rate (%)',
    color: '#f59e0b',
    unit: '%',
    points: [
      { name: 'Jan', value: 3.1 },
      { name: 'Feb', value: 3.4 },
      { name: 'Mar', value: 3.8 },
      { name: 'Apr', value: 4.0 },
      { name: 'May', value: 4.5 },
      { name: 'Jun', value: 4.9 },
    ],
  },
  tickets: {
    label: 'Support Tickets',
    color: '#ec4899',
    unit: 'tickets',
    points: [
      { name: 'Jan', value: 84 },
      { name: 'Feb', value: 76 },
      { name: 'Mar', value: 92 },
      { name: 'Apr', value: 68 },
      { name: 'May', value: 59 },
      { name: 'Jun', value: 54 },
    ],
  },
};

export function createWidget({ type = 'bar', title, datasetKey = 'revenue', position = 0 } = {}) {
  const now = new Date().toISOString();
  const id = `w_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const defaultTitles = {
    bar: 'Monthly Revenue',
    line: 'Growth Trend',
    stat: 'Key Metric',
    table: 'Performance Breakdown',
  };
  return {
    id,
    type,
    title: title || defaultTitles[type] || 'New Widget',
    config: {
      datasetKey,
      color: DATASETS[datasetKey]?.color || '#6366f1',
    },
    position,
    widgetVersion: 1,
    updatedAt: now,
  };
}

export const TEMPLATES = {
  sales: {
    id: 'sales',
    name: 'Sales Overview',
    description: 'Revenue bars, conversion trend, KPI stat card, and regional table.',
    buildWidgets: () => [
      createWidget({ type: 'stat', title: 'Total Pipeline ($k)', datasetKey: 'revenue', position: 0 }),
      createWidget({ type: 'bar', title: 'Monthly Revenue ($k)', datasetKey: 'revenue', position: 1 }),
      createWidget({ type: 'line', title: 'Conversion Trend (%)', datasetKey: 'conversion', position: 2 }),
      createWidget({ type: 'table', title: 'Monthly Revenue Table', datasetKey: 'revenue', position: 3 }),
    ],
  },
  analytics: {
    id: 'analytics',
    name: 'Product Analytics',
    description: 'Active user growth, support load, and engagement metrics.',
    buildWidgets: () => [
      createWidget({ type: 'line', title: 'Active Users Growth', datasetKey: 'users', position: 0 }),
      createWidget({ type: 'bar', title: 'Support Ticket Volume', datasetKey: 'tickets', position: 1 }),
      createWidget({ type: 'stat', title: 'Active Users KPI', datasetKey: 'users', position: 2 }),
    ],
  },
  blank: {
    id: 'blank',
    name: 'Blank Canvas',
    description: 'Start from scratch and compose your own dashboard widgets.',
    buildWidgets: () => [],
  },
};

export function getWidgetNumericTotal(widget) {
  const dataset = DATASETS[widget?.config?.datasetKey] || DATASETS.revenue;
  return dataset.points.reduce((sum, pt) => sum + Number(pt.value || 0), 0);
}
