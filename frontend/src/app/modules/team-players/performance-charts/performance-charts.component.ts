import { ChangeDetectionStrategy, ChangeDetectorRef, Component, Input, NgZone, OnChanges, ViewChild } from '@angular/core';
import { BaseChartDirective } from 'ng2-charts';
import { Chart, ChartConfiguration, ChartDataset, Plugin, registerables, ScriptableLineSegmentContext } from 'chart.js';
import ChartDataLabels, { Context } from 'chartjs-plugin-datalabels';
import { GwFormationLoss, RankHistory, UserInfo } from '../../../core/models/UserInfo.model';
import { Position } from '../../../core/models/player.model';
import { TransferImpact } from '../../../core/models/transfer-impact.model';
import { CHART_COLORS } from '../../../core/chart-colors.constants';

Chart.register(...registerables, ChartDataLabels);

/**
 * Custom Chart.js plugin that draws rank-diff labels at the midpoint
 * between each pair of consecutive data points.
 */
const rankMidpointLabelsPlugin: Plugin<'line'> = {
  id: 'rankMidpointLabels',
  afterDatasetsDraw(chart) {
    const dataset = chart.data.datasets[0];
    if (!dataset) return;
    const data = dataset.data as number[];
    const meta = chart.getDatasetMeta(0);
    const ctx = chart.ctx;

    const FONT_SIZE = 12;
    const OFFSET = 20;
    const PADDING = 3;

    ctx.save();
    ctx.font = `bold ${FONT_SIZE}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    for (let index = 1; index < data.length; index++) {
      const prev = data[index - 1];
      const curr = data[index];
      const diff = prev - curr;
      if (diff === 0) continue;

      const p0 = meta.data[index - 1];
      const p1 = meta.data[index];
      const midX = (p0.x + p1.x) / 2;
      // Always place label above the higher of the two endpoints, not just the midpoint
      const topY = Math.min(p0.y, p1.y) - OFFSET;
      const labelY = Math.max(topY, chart.chartArea.top + FONT_SIZE);

      const label = diff > 0
        ? `+${diff.toLocaleString()}`
        : `-${Math.abs(diff).toLocaleString()}`;

      const textWidth = ctx.measureText(label).width;

      // White background pill so label is readable over the line/fill
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      ctx.beginPath();
      ctx.roundRect(
        midX - textWidth / 2 - PADDING,
        labelY - FONT_SIZE / 2 - PADDING,
        textWidth + PADDING * 2,
        FONT_SIZE + PADDING * 2,
        4
      );
      ctx.fill();

      ctx.fillStyle = diff > 0 ? CHART_COLORS.success : CHART_COLORS.danger;
      ctx.fillText(label, midX, labelY);
    }

    ctx.restore();
  }
};

interface WeeklyGWData {
  gw: number;
  goals: number;
  assists: number;
  cleanSheets: number;
  bonus: number;
  defensive: number;
  total: number;
  goalCount: number;
  assistCount: number;
  cleanSheetCount: number;
  bonusCount: number;
  defensiveCount: number;
}

interface DoughnutLabelContext {
  chart: {
    data: {
      labels?: unknown[];
    };
  };
  dataset?: {
    data?: number[];
  };
  dataIndex: number;
}

@Component({
  selector: 'app-performance-charts',
  templateUrl: './performance-charts.component.html',
  styleUrls: ['./performance-charts.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class PerformanceChartsComponent implements OnChanges {
  @Input() user!: UserInfo;
  @Input() teamValue: number | null = null;
  @Input() transferImpact: TransferImpact | null = null;
  @ViewChild('weeklyBarChart') weeklyBarChartRef?: BaseChartDirective;
  @ViewChild('benchLineChart') benchLineChartRef?: BaseChartDirective;

  activeChart = 'total';

  lineOptions: ChartConfiguration<'line'>['options'] = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: { display: true, align: 'end', labels: { color: 'transparent', boxWidth: 0 } },
      datalabels: {
        anchor: 'end',
        align: 'top',
        offset: 1,
        font: { size: 10 }
      }
    },
  };

  singleLineOptions: ChartConfiguration<'line'>['options'] = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: { display: true, labels: { color: 'transparent', boxWidth: 0 } },
      datalabels: {
        anchor: 'end',
        align: 'top',
        offset: 4,
        font: { size: 10 }
      }
    },
  };

  captainLineOptions: ChartConfiguration<'line'>['options'] = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: { display: true, labels: { color: 'transparent', boxWidth: 0 } },
      datalabels: {
        anchor: 'end',
        align: 'top',
        offset: 4,
        font: { size: 10 }
      },
      tooltip: {
        callbacks: {
          title: (items) => {
            const index = items[0]?.dataIndex ?? -1;
            const captainName = this.captainNamesByGw[index] ?? '';
            return captainName ? `${items[0].label} · ${captainName}` : items[0].label;
          }
        }
      }
    },
    scales: {
      x: {
        ticks: {
          callback: (_tickValue, index) => {
            const captainName = this.captainNamesByGw[index] ?? '';
            const surname = captainName ? (captainName.split(' ').pop() ?? '') : '';
            return surname ? [`GW${index + 1}`, surname] : `GW${index + 1}`;
          }
        }
      }
    }
  };

  teamValueOptions: ChartConfiguration<'line'>['options'] = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: { display: false },
      datalabels: { display: false },
      tooltip: {
        callbacks: {
          label: (item) => ` ${item.dataset.label}: £${Number(item.raw).toFixed(1)}m`
        }
      }
    },
    scales: {
      y: {
        ticks: { callback: (value) => `£${Number(value).toFixed(1)}m` }
      }
    }
  };

  /** Plugin instance passed to the rank history chart canvas only. */
  readonly rankMidpointLabelsPlugin = [rankMidpointLabelsPlugin];

  rankHistoryOptions: ChartConfiguration<'line'>['options'] = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: { display: false },
      datalabels: { display: false },
    },
    scales: {
      y: {
        reverse: true,
        min: 1,
        ticks: {
          includeBounds: true,
          callback: (value) => `${Number(value).toLocaleString()}`
        }
      }
    },
  };

  gwRankOptions: ChartConfiguration<'line'>['options'] = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: { display: false },
      datalabels: {
        display: true,
        align: 'top',
        anchor: 'center',
        formatter: (value: number) => `#${Number(value).toLocaleString()}`,
        font: { size: 10 },
        color: CHART_COLORS.primary
      },
      tooltip: {
        callbacks: {
          label: (item) => ` GW Rank: #${Number(item.raw).toLocaleString()}`
        }
      }
    },
    scales: {
      y: {
        reverse: true,
        min: 1,
        ticks: { callback: (value) => `#${Number(value).toLocaleString()}` }
      }
    }
  };

  barOptions: ChartConfiguration<'bar'>['options'] = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: { legend: { display: true } },
    scales: { x: { stacked: true }, y: { stacked: true } }
  };

  doughnutOptions: ChartConfiguration<'pie'>['options'] = {
    responsive: true,
    maintainAspectRatio: false,
    layout: { padding: { top: 10, right: 8, bottom: 8, left: 8 } },
    plugins: {
      legend: {
        display: true,
        position: 'bottom',
        labels: {
          color: CHART_COLORS.ui.tickLabel,
          padding: 16,
          boxWidth: 12,
          usePointStyle: true,
          font: { size: 12, weight: 'bold' }
        }
      }
    },
    elements: {
      arc: {
        borderWidth: 2,
        borderColor: CHART_COLORS.ui.white
      }
    },
    cutout: '60%'
  };

  pointsByPositionOptions: ChartConfiguration<'doughnut'>['options'] = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: {
        display: true,
        position: 'bottom',
        labels: {
          color: CHART_COLORS.ui.tickLabel,
          padding: 16,
          boxWidth: 12,
          usePointStyle: true,
          generateLabels: (chart) => {
            const dataset = chart.data.datasets[0];
            const values = dataset.data as number[];
            return (chart.data.labels as string[]).map((label, index) => ({
              text: `${label}  ${values[index]} pts`,
              fillStyle: (dataset.backgroundColor as string[])[index],
              strokeStyle: (dataset.backgroundColor as string[])[index],
              lineWidth: 0,
              hidden: false,
              index,
              pointStyle: 'circle' as const,
            }));
          }
        }
      },
      datalabels: {
        display: true,
        color: CHART_COLORS.ui.axisLabel,
        font: { weight: 'bold', size: 11 },
        anchor: 'center',
        align: 'center',
        formatter: (value: number, context: unknown) => this.formatDoughnutPercentLabel(value, context)
      }
    },
    elements: { arc: { borderWidth: 2, borderColor: CHART_COLORS.ui.white } },
    cutout: '62%'
  };

  investmentByPositionOptions: ChartConfiguration<'doughnut'>['options'] = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: {
        display: true,
        position: 'bottom',
        labels: {
          color: CHART_COLORS.ui.tickLabel,
          padding: 16,
          boxWidth: 12,
          usePointStyle: true,
          generateLabels: (chart) => {
            const dataset = chart.data.datasets[0];
            const values = dataset.data as number[];
            return (chart.data.labels as string[]).map((label, index) => ({
              text: `${label}  £${(values[index] as number).toFixed(1)}m`,
              fillStyle: (dataset.backgroundColor as string[])[index],
              strokeStyle: (dataset.backgroundColor as string[])[index],
              lineWidth: 0,
              hidden: false,
              index,
              pointStyle: 'circle' as const,
            }));
          }
        }
      },
      datalabels: {
        display: true,
        color: CHART_COLORS.ui.axisLabel,
        font: { weight: 'bold', size: 11 },
        anchor: 'center',
        align: 'center',
        formatter: (value: number, context: unknown) => this.formatDoughnutPercentLabel(value, context)
      }
    },
    elements: { arc: { borderWidth: 2, borderColor: CHART_COLORS.ui.white } },
    cutout: '62%'
  };

  efficiencyByPositionOptions: ChartConfiguration<'doughnut'>['options'] = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: {
        display: true,
        position: 'bottom',
        labels: {
          color: CHART_COLORS.ui.tickLabel,
          padding: 16,
          boxWidth: 12,
          usePointStyle: true,
          generateLabels: (chart) => {
            const dataset = chart.data.datasets[0];
            const values = dataset.data as number[];
            return (chart.data.labels as string[]).map((label, index) => ({
              text: `${label}  ${(values[index] as number).toFixed(2)} pts/£m`,
              fillStyle: (dataset.backgroundColor as string[])[index],
              strokeStyle: (dataset.backgroundColor as string[])[index],
              lineWidth: 0,
              hidden: false,
              index,
              pointStyle: 'circle' as const,
            }));
          }
        }
      },
      datalabels: {
        display: true,
        color: CHART_COLORS.ui.axisLabel,
        font: { weight: 'bold', size: 11 },
        anchor: 'center',
        align: 'center',
        formatter: (value: number) => `${value.toFixed(2)}`
      },
      tooltip: {
        callbacks: {
          label: (item) => `${Number(item.raw).toFixed(2)} pts/£m`
        }
      }
    },
    elements: { arc: { borderWidth: 2, borderColor: CHART_COLORS.ui.white } },
    cutout: '62%'
  };

  weeklyBarOptions: ChartConfiguration<'bar'>['options'];

  formationPointsOptions: ChartConfiguration<'doughnut'>['options'] = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: {
        display: true,
        position: 'bottom',
        labels: {
          color: CHART_COLORS.ui.tickLabel,
          padding: 16,
          boxWidth: 12,
          usePointStyle: true,
          generateLabels: (chart) => {
            const dataset = chart.data.datasets[0];
            const values = dataset.data as number[];
            return (chart.data.labels as string[]).map((label, index) => ({
              text: `${label}  ${values[index]} pts/GW`,
              fillStyle: (dataset.backgroundColor as string[])[index],
              strokeStyle: (dataset.backgroundColor as string[])[index],
              lineWidth: 0,
              hidden: false,
              index,
              pointStyle: 'circle' as const,
            }));
          }
        }
      },
      datalabels: {
        display: true,
        color: CHART_COLORS.ui.white,
        font: { weight: 'bold', size: 11 },
        anchor: 'center',
        align: 'center',
        formatter: (value: number, context: unknown) => this.formatDoughnutPercentLabel(value, context)
      }
    },
    elements: { arc: { borderWidth: 2, borderColor: CHART_COLORS.ui.white } },
    cutout: '62%'
  };

  formationGwPointsOptions: ChartConfiguration<'bar'>['options'] = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: { display: false },
      datalabels: {
        color: CHART_COLORS.ui.white,
        font: { size: 11, weight: 'bold' },
        anchor: 'end',
        align: 'start',
        formatter: (value: number) => `${value} pts`
      },
      tooltip: {
        callbacks: {
          label: (item) => ` Total: ${item.raw} pts`
        }
      }
    },
    scales: {
      x: { ticks: { color: CHART_COLORS.ui.axisLabel, font: { size: 13, weight: 'bold' } }, grid: { display: false } },
      y: {
        beginAtZero: true,
        ticks: { color: CHART_COLORS.ui.axisLabel },
        grid: { color: CHART_COLORS.ui.gridLine }
      }
    }
  };

  formationFrequencyOptions: ChartConfiguration<'doughnut'>['options'] = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: {
        display: true,
        position: 'bottom',
        labels: {
          color: CHART_COLORS.ui.tickLabel,
          padding: 16,
          boxWidth: 12,
          usePointStyle: true,
          font: { size: 12, weight: 'bold' }
        }
      },
      datalabels: {
        display: true,
        color: CHART_COLORS.ui.white,
        font: { weight: 'bold', size: 11 },
        anchor: 'center',
        align: 'center',
        formatter: (value: number, context: unknown) => this.formatDoughnutPercentLabel(value, context)
      }
    },
    elements: { arc: { borderWidth: 2, borderColor: CHART_COLORS.ui.white } },
    cutout: '62%'
  };

  totalPointsChart: ChartConfiguration<'line'>['data'] = { labels: [], datasets: [] };
  rankHistoryChart: ChartConfiguration<'line'>['data'] = { labels: [], datasets: [] };
  captainPointsChart: ChartConfiguration<'line'>['data'] = { labels: [], datasets: [] };
  benchPointsChart: ChartConfiguration<'line'>['data'] = { labels: [], datasets: [] };
  pointsByPositionChart: ChartConfiguration<'doughnut'>['data'] = { labels: [], datasets: [] };
  investmentByPositionChart: ChartConfiguration<'doughnut'>['data'] = { labels: [], datasets: [] };
  efficiencyByPositionChart: ChartConfiguration<'doughnut'>['data'] = { labels: [], datasets: [] };
  weeklyOverviewChart: ChartConfiguration<'bar'>['data'] = { labels: [], datasets: [] };
  teamValueChart: ChartConfiguration<'line'>['data'] = { labels: [], datasets: [] };
  gwRankChart: ChartConfiguration<'line'>['data'] = { labels: [], datasets: [] };
  formationPointsChart: ChartConfiguration<'doughnut'>['data'] = { labels: [], datasets: [] };
  formationFrequencyChart: ChartConfiguration<'doughnut'>['data'] = { labels: [], datasets: [] };
  formationGwPointsChart: ChartConfiguration<'bar'>['data'] = { labels: [], datasets: [] };
  formationSummary: { mostUsed: string; mostUsedCount: number; bestAvg: string; bestAvgPts: number } = { mostUsed: '-', mostUsedCount: 0, bestAvg: '-', bestAvgPts: 0 };

  formationLossChart: ChartConfiguration<'bar'>['data'] = { labels: [], datasets: [] };
  formationLossOptions: ChartConfiguration<'bar'>['options'];
  formationLossSummary = { totalLost: 0, worstGw: 0, worstGwLoss: 0, optimalGws: 0 };
  private formationLossData: GwFormationLoss[] = [];

  transferMode: 'swaps' | 'hits' = 'swaps';
  transferSwapsChart: ChartConfiguration<'bar'>['data'] = { labels: [], datasets: [] };
  transferHitsChart: ChartConfiguration<'bar'>['data'] = { labels: [], datasets: [] };
  transferSwapsOptions: ChartConfiguration<'bar'>['options'];
  transferHitsOptions: ChartConfiguration<'bar'>['options'];
  rankMode: 'overall' | 'gw' = 'overall';
  positionSummary = { pointsPerMillion: 0, averagePlayerValue: 0 };

  topCaptain = '';
  topCaptainCount = 0;
  topCaptainPhoto = 0;
  captainNamesByGw: string[] = [];
  totalBenchWasted = 0;
  benchWastedWeeks = 0;
  bestGWScore = 0;
  bestGWNumber = 0;

  gwsAboveAverage = 0;
  gwsBelowAverage = 0;
  gwsEqualToAverage = 0;
  longestStreakAboveAverage = 0;

  bestOverallRank = 0;
  bestOverallRankGw = 0;
  gwsRankClimbed = 0;
  gwsRankDropped = 0;
  longestClimbingStreak = 0;

  bestGwRank = 0;
  bestGwRankGw = 0;
  averageGwRank = 0;
  gwsInTopHundredK = 0;

  totalCaptainPoints = 0;
  avgCaptainPointsPerGw = 0;
  bestCaptainHaul = 0;
  bestCaptainHaulGw = 0;
  bestCaptainHaulName = '';
  captainBlanks = 0;

  teamValueGained = 0;
  peakWealth = 0;
  peakWealthGw = 0;
  currentBank = 0;

  bestTransferGw = 0;
  bestTransferGwImpact = 0;
  worstTransferGw = 0;
  worstTransferGwImpact = 0;
  totalTransfersMade = 0;
  hitGws = 0;

  weeklyGWData: WeeklyGWData[] = [];
  weeklyMode: 'gw' | 'cumulative' = 'gw';
  benchGWData: number[] = [];
  benchMode: 'gw' | 'cumulative' = 'gw';
  totalBenchPoints = 0;
  weeklyHoveredGW: WeeklyGWData | null = null;
  weeklySeasonSummary = { total: 0, avgPerGW: 0, bestGW: 0, bestGWNum: 0, worstGW: 0, worstGWNum: 0 };

  private readonly positionColors: Record<string, string> = {
    [Position.GKP]: CHART_COLORS.position.gkp,
    [Position.DEF]: CHART_COLORS.position.def,
    [Position.MID]: CHART_COLORS.position.mid,
    [Position.FWD]: CHART_COLORS.position.fwd,
  };

  private readonly positionDisplayNames: Record<string, string> = {
    [Position.GKP]: 'Goalkeepers',
    [Position.DEF]: 'Defenders',
    [Position.MID]: 'Midfielders',
    [Position.FWD]: 'Forwards',
  };

  constructor(private readonly zone: NgZone, private readonly cdr: ChangeDetectorRef) {
    this.transferSwapsOptions = this.buildTransferBarOptions('Points from Swaps', false);
    this.transferHitsOptions = this.buildTransferBarOptions('Hit Penalty', true);
    this.formationLossOptions = this.buildFormationLossOptions();
    this.weeklyBarOptions = {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        datalabels: {
          color: CHART_COLORS.ui.white,
          font: { size: 10, weight: 'bold' },
          anchor: 'center',
          align: 'center',
          offset: 0,
          formatter: (value: number) => value > 0 ? value : ''
        }
      },
      scales: {
        x: { stacked: false, ticks: { autoSkip: true, maxRotation: 0, color: CHART_COLORS.ui.axisLabel }, grid: { color: CHART_COLORS.ui.gridLine } },
        y: { stacked: false, ticks: { color: CHART_COLORS.ui.axisLabel }, grid: { color: CHART_COLORS.ui.gridLine } }
      },
      onHover: (_event, elements, chart) => {
        this.zone.run(() => {
          if (elements.length > 0) {
            const index = elements[0].index;
            this.weeklyHoveredGW = this.weeklyGWData[index] ?? null;
            this.dimWeeklyBars(index, chart);
          } else {
            this.weeklyHoveredGW = null;
            this.dimWeeklyBars(-1, chart);
          }
          this.cdr.markForCheck();
        });
      }
    };
  }

  /**
   * Rebuilds all chart data whenever the `user` input reference changes.
   */
  ngOnChanges(): void {
    if (this.user) {
      this.prepareChartData();
      this.prepareRankHistoryChart();
      this.prepareTeamValueChart();
      this.prepareWeeklyStats();
      this.preparePositionCharts();
      this.prepareCaptainHighlight();
      this.prepareBenchWasted();
      this.prepareBestGW();
      this.prepareFormationCharts();
      this.prepareFormationLossChart();
    }
    if (this.transferImpact) {
      this.prepareTransferCharts();
    }
  }

  /**
   * Prepares the overall rank history and GW rank chart data
   * with segment coloring to indicate rank improvement or decline.
   */
  prepareRankHistoryChart(): void {
    const history = this.user.rankHistory ?? [];
    const labels = history.map(rank => `GW${rank.gameWeek}`);
    const overallRanks = history.map(rank => rank.overallRank);
    const gwRanks = history.map(rank => rank.gwRank);

    this.gwRankChart = {
      labels,
      datasets: [{
        data: gwRanks,
        label: 'GW Rank',
        borderColor: CHART_COLORS.primary,
        borderDash: [6, 4],
        fill: 'start',
        pointRadius: 5,
        tension: 0.3,
        segment: {
          borderColor: (ctx: ScriptableLineSegmentContext) => {
            const prev = ctx.p0.parsed.y ?? 0;
            const curr = ctx.p1.parsed.y ?? 0;
            if (curr < prev) return CHART_COLORS.success;
            if (curr > prev) return CHART_COLORS.danger;
            return CHART_COLORS.primary;
          },
          backgroundColor: (ctx: ScriptableLineSegmentContext) => {
            const prev = ctx.p0.parsed.y ?? 0;
            const curr = ctx.p1.parsed.y ?? 0;
            if (curr < prev) return CHART_COLORS.successAlpha15;
            if (curr > prev) return CHART_COLORS.dangerAlpha15;
            return CHART_COLORS.primaryAlpha15;
          }
        },
        pointBackgroundColor: gwRanks.map((rank, index) => {
          if (index === 0) return CHART_COLORS.primary;
          return rank < gwRanks[index - 1] ? CHART_COLORS.success : rank > gwRanks[index - 1] ? CHART_COLORS.danger : CHART_COLORS.primary;
        })
      }]
    };

    this.rankHistoryChart = {
      labels,
      datasets: [{
        data: overallRanks,
        label: 'Overall Rank',
        borderColor: CHART_COLORS.primary,
        borderDash: [6, 4],
        fill: 'start',
        pointRadius: 5,
        tension: 0.3,
        segment: {
          borderColor: (ctx: ScriptableLineSegmentContext) => {
            const prev = ctx.p0.parsed.y ?? 0;
            const curr = ctx.p1.parsed.y ?? 0;
            if (curr < prev) return CHART_COLORS.success; // rank improved (lower number)
            if (curr > prev) return CHART_COLORS.danger;  // rank worsened
            return CHART_COLORS.primary;                  // unchanged
          },
          backgroundColor: (ctx: ScriptableLineSegmentContext) => {
            const prev = ctx.p0.parsed.y ?? 0;
            const curr = ctx.p1.parsed.y ?? 0;
            if (curr < prev) return CHART_COLORS.successAlpha15;
            if (curr > prev) return CHART_COLORS.dangerAlpha15;
            return CHART_COLORS.primaryAlpha15;
          }
        },
        pointBackgroundColor: overallRanks.map((rank, index) => {
          if (index === 0) return CHART_COLORS.primary;
          return rank < overallRanks[index - 1] ? CHART_COLORS.success : rank > overallRanks[index - 1] ? CHART_COLORS.danger : CHART_COLORS.primary;
        })
      }]
    };

    this.computeOverallRankStats(history, overallRanks);
    this.computeGwRankStats(history, gwRanks);
  }

  /**
   * Computes overall rank summary stats: peak rank, GWs climbed/dropped,
   * and the longest consecutive streak of rank improvement.
   *
   * @param history - The rank history entries from the user data.
   * @param overallRanks - Pre-mapped array of overall rank values per GW.
   */
  private computeOverallRankStats(history: RankHistory[], overallRanks: number[]): void {
    if (history.length === 0) return;

    let bestRank = Infinity;
    let bestRankGw = 0;
    let climbed = 0;
    let dropped = 0;
    let currentStreak = 0;
    let longestStreak = 0;

    overallRanks.forEach((rank, index) => {
      if (rank < bestRank) {
        bestRank = rank;
        bestRankGw = history[index].gameWeek;
      }
      if (index === 0) return;
      if (rank < overallRanks[index - 1]) {
        climbed++;
        currentStreak++;
        if (currentStreak > longestStreak) longestStreak = currentStreak;
      } else if (rank > overallRanks[index - 1]) {
        dropped++;
        currentStreak = 0;
      } else {
        currentStreak = 0;
      }
    });

    this.bestOverallRank = bestRank === Infinity ? 0 : bestRank;
    this.bestOverallRankGw = bestRankGw;
    this.gwsRankClimbed = climbed;
    this.gwsRankDropped = dropped;
    this.longestClimbingStreak = longestStreak;
  }

  /**
   * Computes GW rank summary stats: best single-GW rank, average GW rank,
   * and the number of gameweeks the user finished in the global top 100k.
   *
   * @param history - The rank history entries from the user data.
   * @param gwRanks - Pre-mapped array of GW rank values per GW.
   */
  private computeGwRankStats(history: RankHistory[], gwRanks: number[]): void {
    if (history.length === 0) return;

    let bestRank = Infinity;
    let bestRankGw = 0;
    let rankSum = 0;
    let topHundredKCount = 0;

    gwRanks.forEach((rank, index) => {
      if (rank < bestRank) {
        bestRank = rank;
        bestRankGw = history[index].gameWeek;
      }
      rankSum += rank;
      if (rank <= 100_000) topHundredKCount++;
    });

    this.bestGwRank = bestRank === Infinity ? 0 : bestRank;
    this.bestGwRankGw = bestRankGw;
    this.averageGwRank = gwRanks.length > 0 ? Math.round(rankSum / gwRanks.length) : 0;
    this.gwsInTopHundredK = topHundredKCount;
  }

  /**
   * Toggles between overall rank and GW rank chart display.
   */
  toggleRankMode(): void {
    this.rankMode = this.rankMode === 'overall' ? 'gw' : 'overall';
  }

  /**
   * Prepares the team value and total wealth (value + bank) line chart data
   * from the user's rank history, excluding entries missing value or bank data.
   */
  prepareTeamValueChart(): void {
    const history = (this.user.rankHistory ?? []).filter(rank => rank.teamValue != null && rank.bank != null);
    if (!history.length) return;

    const labels = history.map(rank => `GW${rank.gameWeek}`);
    const teamValues = history.map(rank => rank.teamValue);
    // FPL API stores bank in tenths of millions (e.g. 6 = £0.6m) — divide by 10 to match teamValue unit
    const totals     = history.map((rank, index) => +(teamValues[index] + rank.bank / 10).toFixed(1));

    this.teamValueChart = {
      labels,
      datasets: [
        {
          label: 'Squad Value',
          data: teamValues,
          borderColor: CHART_COLORS.primary,
          backgroundColor: CHART_COLORS.primaryAlpha07,
          pointBackgroundColor: CHART_COLORS.primary,
          fill: false,
          pointRadius: 5,
          tension: 0.3
        },
        {
          label: 'Total Wealth',
          data: totals,
          borderColor: CHART_COLORS.gold,
          backgroundColor: CHART_COLORS.goldAlpha07,
          pointBackgroundColor: CHART_COLORS.gold,
          fill: false,
          pointRadius: 5,
          tension: 0.3,
          borderDash: [2, 2]
        }
      ]
    };

    this.computeTeamValueStats(history, teamValues, totals);
  }

  /**
   * Computes team value summary stats: value gained since GW1,
   * peak total wealth with the gameweek it occurred, and current bank balance.
   *
   * @param history - Filtered rank history entries that have team value and bank data.
   * @param teamValues - Pre-mapped squad values per entry.
   * @param totals - Pre-mapped total wealth (squad value + bank) per entry.
   */
  private computeTeamValueStats(history: RankHistory[], teamValues: number[], totals: number[]): void {
    if (history.length === 0) return;

    this.teamValueGained = +(teamValues[teamValues.length - 1] - teamValues[0]).toFixed(1);
    this.currentBank = +(history[history.length - 1].bank / 10).toFixed(1);

    let peakWealth = 0;
    let peakWealthGw = 0;
    totals.forEach((wealth, index) => {
      if (wealth > peakWealth) {
        peakWealth = wealth;
        peakWealthGw = history[index].gameWeek;
      }
    });

    this.peakWealth = peakWealth;
    this.peakWealthGw = peakWealthGw;
  }

  /**
   * Calculates the user's best single-gameweek score and stores the
   * corresponding gameweek number.
   */
  prepareBestGW(): void {
    const gameWeekCount = this.user.currentGameWeek;
    const totalPoints = new Array(gameWeekCount).fill(0);

    this.user.players.forEach(player => {
      player.performances.forEach(performance => {
        const index = performance.gameWeek - 1;
        if (index < 0 || index >= gameWeekCount) return;
        if (performance.wasInMyTeam && performance.multiplier > 0) {
          totalPoints[index] += performance.points * performance.multiplier;
        }
        if (player.position === Position.Manager && performance.wasInMyTeam && performance.wasBenched) {
          totalPoints[index] += performance.points;
        }
      });
    });

    let maxScore = 0;
    let maxGameWeek = 1;
    totalPoints.forEach((points, index) => {
      if (points > maxScore) {
        maxScore = points;
        maxGameWeek = index + 1;
      }
    });

    this.bestGWScore = maxScore;
    this.bestGWNumber = maxGameWeek;
  }

  /**
   * Prepares the total points, captain points, and bench points chart data
   * by iterating over all player performances.
   */
  prepareChartData(): void {
    const gameWeekCount = this.user.currentGameWeek;
    const labels = Array.from({ length: gameWeekCount }, (_, index) => `GW${index + 1}`);
    const totalPoints   = new Array(gameWeekCount).fill(0);
    const captainPoints = new Array(gameWeekCount).fill(0);
    const benchPoints   = new Array(gameWeekCount).fill(0);

    const captainNamesByGw: string[] = new Array(gameWeekCount).fill('');
    this.user.players.forEach(player => {
      if (player.position !== Position.Manager) {
        player.performances.forEach(performance => {
          const index = performance.gameWeek - 1;
          if (index >= 0 && index < gameWeekCount && performance.wasInMyTeam && !performance.wasBenched && performance.multiplier > 1) {
            captainNamesByGw[index] = player.name;
          }
        });
      }
      this.accumulatePlayerPoints(player, totalPoints, captainPoints, benchPoints, gameWeekCount);
    });
    this.captainNamesByGw = captainNamesByGw;

    const averages = Array.from({ length: gameWeekCount }, (_, index) =>
      this.user.gameWeekAverages?.[index + 1] ?? null
    );

    const highScores = Array.from({ length: gameWeekCount }, (_, index) =>
      this.user.gameWeekHighScores?.[index + 1] ?? null
    );

    this.totalPointsChart = {
      labels,
      datasets: [
        {
          data: totalPoints,
          label: 'Total Points',
          borderColor: CHART_COLORS.primary,
          backgroundColor: CHART_COLORS.primaryAlpha07,
          fill: true,
          pointRadius: 5,
          tension: 0.3
        },
        {
          data: averages,
          label: 'GW Average',
          borderDash: [6, 4],
          borderColor: CHART_COLORS.pink,
          backgroundColor: 'transparent',
          fill: false,
          pointRadius: 5,
          tension: 0.3
        },
        {
          data: highScores,
          label: 'GW High Score',
          borderDash: [3, 3],
          borderColor: CHART_COLORS.gold,
          backgroundColor: 'transparent',
          fill: false,
          pointRadius: 5,
          tension: 0.3
        }
      ]
    };
    this.captainPointsChart = {
      labels,
      datasets: [
        {
          data: captainPoints,
          label: 'Captain Points',
          fill: true,
          pointRadius: 5,
          tension: 0.3,

        }
      ]
    };
    this.benchGWData = benchPoints;
    this.totalBenchPoints = benchPoints.reduce((sum, value) => sum + value, 0);
    this.benchMode = 'gw';
    this.buildBenchChart();
    this.computeVsAverageStats(totalPoints, averages);
    this.computeCaptainStats(captainPoints, captainNamesByGw);
  }

  /**
   * Counts how many gameweeks the user scored above, below, or equal to the GW average,
   * and calculates the longest consecutive streak of gameweeks above the average.
   *
   * @param totalPoints - The user's total points per gameweek.
   * @param averages - The GW average scores (null for gameweeks without data).
   */
  private computeVsAverageStats(totalPoints: number[], averages: (number | null)[]): void {
    let above = 0;
    let below = 0;
    let equal = 0;
    let currentStreak = 0;
    let longestStreak = 0;

    totalPoints.forEach((points, index) => {
      const average = averages[index];
      if (average === null) return;

      if (points > average) {
        above++;
        currentStreak++;
        if (currentStreak > longestStreak) longestStreak = currentStreak;
      } else if (points < average) {
        below++;
        currentStreak = 0;
      } else {
        equal++;
        currentStreak = 0;
      }
    });

    this.gwsAboveAverage = above;
    this.gwsBelowAverage = below;
    this.gwsEqualToAverage = equal;
    this.longestStreakAboveAverage = longestStreak;
  }

  /**
   * Computes captain summary stats: total points, average per GW,
   * best single-GW haul with the captain's name, and number of blanks.
   * A blank is defined as a GW where the captain contributed ≤ 4 points
   * (i.e. scored 0–2 actual points with a standard 2× multiplier).
   *
   * @param captainPoints - Captain point contributions per GW (actual points × multiplier).
   * @param captainNames - Captain player name per GW index.
   */
  private computeCaptainStats(captainPoints: number[], captainNames: string[]): void {
    const playedGws = captainPoints.filter(points => points > 0).length;
    const total = captainPoints.reduce((sum, points) => sum + points, 0);

    let bestHaul = 0;
    let bestHaulGw = 0;
    let bestHaulName = '';
    let blanks = 0;

    captainPoints.forEach((points, index) => {
      if (points > bestHaul) {
        bestHaul = points;
        bestHaulGw = index + 1;
        bestHaulName = captainNames[index] ?? '';
      }
      if (points <= 4) blanks++;
    });

    this.totalCaptainPoints = total;
    this.avgCaptainPointsPerGw = playedGws > 0 ? Math.round(total / playedGws) : 0;
    this.bestCaptainHaul = bestHaul;
    this.bestCaptainHaulGw = bestHaulGw;
    this.bestCaptainHaulName = bestHaulName.split(' ').pop() ?? bestHaulName;
    this.captainBlanks = blanks;
  }

  /**
   * Builds the bench points chart in either per-GW or cumulative mode.
   */
  buildBenchChart(): void {
    const labels = Array.from({ length: this.benchGWData.length }, (_, index) => `GW${index + 1}`);
    const data = this.computeSeriesData(this.benchGWData, this.benchMode);
    this.benchPointsChart = {
      labels,
      datasets: [{
        data,
        label: this.benchMode === 'gw' ? 'Bench Points' : 'Cumulative Bench Pts',
        borderColor: CHART_COLORS.pink,
        backgroundColor: CHART_COLORS.pinkAlpha25,
        fill: true,
        pointRadius: 5,
        tension: 0.3
      }]
    };
  }

  /**
   * Toggles between per-GW and cumulative bench points display,
   * updating the existing chart in-place when the chart reference is available.
   */
  toggleBenchMode(): void {
    this.benchMode = this.benchMode === 'gw' ? 'cumulative' : 'gw';
    const chart = this.benchLineChartRef?.chart;
    if (!chart) {
      this.buildBenchChart();
      return;
    }
    const data = this.computeSeriesData(this.benchGWData, this.benchMode);
    chart.data.datasets[0].data = data;
    (chart.data.datasets[0] as ChartDataset<'line'>).label =
      this.benchMode === 'gw' ? 'Bench Points' : 'Cumulative Bench Pts';
    chart.update('none');
  }

  /**
   * Prepares the per-gameweek breakdown of goal, assist, clean sheet, and bonus
   * points contributed by outfield starters, and builds the weekly overview chart.
   */
  prepareWeeklyStats(): void {
    const gameWeekCount = this.user.currentGameWeek;
    const goals           = new Array(gameWeekCount).fill(0);
    const assists         = new Array(gameWeekCount).fill(0);
    const cleanSheets     = new Array(gameWeekCount).fill(0);
    const bonus           = new Array(gameWeekCount).fill(0);
    const defensive       = new Array(gameWeekCount).fill(0);
    const goalCount       = new Array(gameWeekCount).fill(0);
    const assistCount     = new Array(gameWeekCount).fill(0);
    const cleanSheetCount = new Array(gameWeekCount).fill(0);
    const bonusCount      = new Array(gameWeekCount).fill(0);
    const defensiveCount  = new Array(gameWeekCount).fill(0);

    this.user.players.forEach(player => {
      if (player.position === Position.Manager) return;
      player.performances.forEach(performance => {
        const index = performance.gameWeek - 1;
        if (index < 0 || index >= gameWeekCount || !performance.wasInMyTeam || performance.multiplier === 0) return;

        goals[index]   += performance.goalsScored * this.getGoalPoints(player.position);
        assists[index] += performance.assists * 3;
        const cleanSheetPoints = performance.cleanSheet ? this.getCleanSheetPoints(player.position) : 0;
        cleanSheets[index] += cleanSheetPoints;
        bonus[index]   += performance.bonusPoints;
        goalCount[index]   += performance.goalsScored;
        assistCount[index] += performance.assists;
        if (cleanSheetPoints > 0) cleanSheetCount[index]++;
        if (performance.bonusPoints > 0) bonusCount[index]++;

        const threshold = this.getDefensiveContributionThreshold(player.position);
        if (threshold !== null && performance.defensiveContribution > 0) {
          const dcPoints = Math.floor(performance.defensiveContribution / threshold) * 2;
          defensive[index] += dcPoints;
          if (dcPoints > 0) defensiveCount[index]++;
        }
      });
    });

    this.weeklyGWData = Array.from({ length: gameWeekCount }, (_, index) => ({
      gw: index + 1,
      goals: goals[index],
      assists: assists[index],
      cleanSheets: cleanSheets[index],
      bonus: bonus[index],
      defensive: defensive[index],
      total: goals[index] + assists[index] + cleanSheets[index] + bonus[index] + defensive[index],
      goalCount: goalCount[index],
      assistCount: assistCount[index],
      cleanSheetCount: cleanSheetCount[index],
      bonusCount: bonusCount[index],
      defensiveCount: defensiveCount[index],
    }));

    const totals = this.weeklyGWData.map(data => data.total);
    const seasonTotal = totals.reduce((sum, value) => sum + value, 0);
    const nonZeroCount = totals.filter(value => value > 0).length;
    let bestScore = 0, bestGameWeek = 0, worstScore = Infinity, worstGameWeek = 0;
    this.weeklyGWData.forEach(data => {
      if (data.total > bestScore) { bestScore = data.total; bestGameWeek = data.gw; }
      if (data.total < worstScore) { worstScore = data.total; worstGameWeek = data.gw; }
    });

    this.weeklySeasonSummary = {
      total: seasonTotal,
      avgPerGW: nonZeroCount > 0 ? Math.round(seasonTotal / nonZeroCount) : 0,
      bestGW: bestScore,
      bestGWNum: bestGameWeek,
      worstGW: worstScore === Infinity ? 0 : worstScore,
      worstGWNum: worstGameWeek
    };

    this.buildWeeklyOverviewChart();
  }

  /**
   * Builds the weekly overview bar chart in either per-GW or cumulative mode.
   */
  buildWeeklyOverviewChart(): void {
    const labels = this.weeklyGWData.map(data => `GW${data.gw}`);
    const data = this.computeSeriesData(
      this.weeklyGWData.map(entry => entry.total),
      this.weeklyMode
    );
    this.weeklyOverviewChart = {
      labels,
      datasets: [{
        data,
        label: this.weeklyMode === 'gw' ? 'FPL Pts' : 'Cumulative Pts',
        backgroundColor: this.weeklyGWData.map(() => CHART_COLORS.primary),
        borderRadius: 4
      }]
    };
  }

  /**
   * Toggles between per-GW and cumulative weekly stats display,
   * updating the existing chart in-place when the chart reference is available.
   */
  toggleWeeklyMode(): void {
    this.weeklyMode = this.weeklyMode === 'gw' ? 'cumulative' : 'gw';
    this.weeklyHoveredGW = null;

    const chart = this.weeklyBarChartRef?.chart;
    if (!chart) {
      this.buildWeeklyOverviewChart();
      return;
    }

    const data = this.computeSeriesData(
      this.weeklyGWData.map(entry => entry.total),
      this.weeklyMode
    );
    chart.data.datasets[0].data = data;
    const dataset = chart.data.datasets[0] as ChartDataset<'bar'>;
    dataset.label = this.weeklyMode === 'gw' ? 'FPL Pts' : 'Cumulative Pts';
    dataset.backgroundColor = this.weeklyGWData.map(() => CHART_COLORS.primary);
    chart.update('none');
  }

  /**
   * Dims all bars in the weekly chart except the one at `hoveredIndex`.
   * Pass `-1` to reset all bars to full opacity.
   *
   * @param hoveredIndex - Index of the hovered bar, or -1 to clear the highlight.
   * @param chart - The Chart.js instance to update.
   */
  dimWeeklyBars(hoveredIndex: number, chart: Chart): void {
    chart.data.datasets[0].backgroundColor = this.weeklyGWData.map((_, index) =>
      hoveredIndex === -1 || index === hoveredIndex ? CHART_COLORS.primary : CHART_COLORS.primaryAlpha25
    );
    chart.update('none');
  }

  /**
   * Prepares points, squad investment, and efficiency breakdown doughnut charts
   * grouped by player position.
   */
  preparePositionCharts(): void {
    const { labels, points, costs, colors } = this.computePositionBreakdown();
    const totalCost    = costs.reduce((sum, value) => sum + value, 0);
    const totalPoints  = points.reduce((sum, value) => sum + value, 0);
    const totalPlayers = this.user.players.filter(player => player.position !== Position.Manager).length;

    this.positionSummary = {
      pointsPerMillion: totalCost > 0 ? totalPoints / totalCost : 0,
      averagePlayerValue: totalPlayers > 0 ? totalCost / totalPlayers : 0,
    };
    this.pointsByPositionChart      = { labels, datasets: [{ data: points, backgroundColor: colors }] };
    this.investmentByPositionChart  = { labels, datasets: [{ data: costs,  backgroundColor: colors }] };
    this.efficiencyByPositionChart  = {
      labels,
      datasets: [{ data: points.map((pts, index) => costs[index] > 0 ? pts / costs[index] : 0), backgroundColor: colors }]
    };
  }

  /**
   * Aggregates per-position labels, total points, squad costs, and display colors
   * for the four outfield positions.
   *
   * @returns An object with parallel arrays: `labels`, `points`, `costs`, `colors`.
   */
  private computePositionBreakdown(): { labels: string[]; points: number[]; costs: number[]; colors: string[] } {
    const labels: string[] = [];
    const points: number[] = [];
    const costs:  number[] = [];
    const colors: string[] = [];

    [Position.GKP, Position.DEF, Position.MID, Position.FWD].forEach(position => {
      const playersInPosition = this.user.players.filter(player => player.position === position);
      if (playersInPosition.length === 0) return;

      const totalPoints = playersInPosition.reduce((sum, player) => {
        return sum + player.performances
          .filter(perf => perf.wasInMyTeam && perf.multiplier > 0)
          .reduce((pts, perf) => pts + perf.points * perf.multiplier, 0);
      }, 0);

      labels.push(this.getPositionDisplayLabel(position));
      points.push(totalPoints);
      costs.push(playersInPosition.reduce((sum, player) => sum + player.nowCost, 0));
      colors.push(this.positionColors[position] || CHART_COLORS.ui.fallback);
    });

    return { labels, points, costs, colors };
  }

  /**
   * Calculates and stores the most-captained player's name, code (for photo),
   * and the number of times they were captained.
   */
  prepareCaptainHighlight(): void {
    let maxCount = 0;
    let topPlayer = '';
    let topCode = 0;

    this.user.players.forEach(player => {
      if (player.position === Position.Manager) return;
      const count = player.performances.filter(performance => performance.wasCaptain).length;
      if (count > maxCount) {
        maxCount = count;
        topPlayer = player.name;
        topCode = player.code;
      }
    });

    this.topCaptain = topPlayer;
    this.topCaptainCount = maxCount;
    this.topCaptainPhoto = topCode;
  }

  /**
   * Calculates total bench points wasted (bench outscored the worst starter)
   * and the number of gameweeks this occurred, excluding bench boost gameweeks.
   */
  prepareBenchWasted(): void {
    const gameWeekCount = this.user.currentGameWeek;
    let totalWasted = 0;
    let weeksWasted = 0;

    for (let gameWeek = 1; gameWeek <= gameWeekCount; gameWeek++) {
      const isBenchBoostGameWeek = this.user.players.some(player =>
        player.performances.some(performance =>
          performance.gameWeek === gameWeek && performance.wasInMyTeam && performance.wasBenched && performance.multiplier > 0
        )
      );

      if (isBenchBoostGameWeek) continue;

      let benchTotal = 0;
      let lowestStarterPoints = Infinity;

      this.user.players.forEach(player => {
        if (player.position === Position.Manager) return;
        const performance = player.performances.find(perf => perf.gameWeek === gameWeek && perf.wasInMyTeam);
        if (!performance) return;

        if (performance.wasBenched) {
          benchTotal += performance.points;
        } else if (performance.multiplier > 0 && performance.points < lowestStarterPoints) {
          lowestStarterPoints = performance.points;
        }
      });

      if (benchTotal > 0 && lowestStarterPoints !== Infinity && benchTotal > lowestStarterPoints) {
        totalWasted += benchTotal - lowestStarterPoints;
        weeksWasted++;
      }
    }

    this.totalBenchWasted = totalWasted;
    this.benchWastedWeeks = weeksWasted;
  }

  /**
   * Switches the active chart tab to the given chart type.
   *
   * @param type - The chart type identifier to activate.
   */
  showChart(type: string): void { this.activeChart = type; }

  /**
   * Builds the swap-impact and hit-cost bar charts from the transfer impact input.
   */
  prepareTransferCharts(): void {
    if (!this.transferImpact) return;
    const gwData = this.transferImpact.perGameWeek;
    const labels = gwData.map(gw => `GW${gw.gameWeek}`);

    this.transferSwapsChart = {
      labels,
      datasets: [{
        data: gwData.map(gw => gw.swapImpact),
        label: 'Swap Impact',
        backgroundColor: gwData.map(gw => gw.swapImpact < 0 ? CHART_COLORS.danger : CHART_COLORS.success),
        borderRadius: 4
      }]
    };

    this.transferHitsChart = {
      labels,
      datasets: [{
        data: gwData.map(gw => Math.abs(gw.hitCost)),
        label: 'Hit Penalty',
        backgroundColor: gwData.map(gw => gw.hitCost < 0 ? CHART_COLORS.danger : CHART_COLORS.primaryAlpha25),
        borderRadius: 4
      }]
    };

    this.computeTransferStats(gwData);
  }

  /**
   * Computes transfer summary stats: best and worst single-GW swap impact,
   * total number of individual transfers made, and number of GWs where a hit was taken.
   *
   * @param gwData - Per-gameweek transfer impact data.
   */
  private computeTransferStats(gwData: TransferImpact['perGameWeek']): void {
    let bestImpact = -Infinity;
    let bestGw = 0;
    let worstImpact = Infinity;
    let worstGw = 0;
    let totalTransfers = 0;
    let hitGws = 0;

    gwData.forEach(gw => {
      if (gw.swapImpact > bestImpact) { bestImpact = gw.swapImpact; bestGw = gw.gameWeek; }
      if (gw.swapImpact < worstImpact) { worstImpact = gw.swapImpact; worstGw = gw.gameWeek; }
      totalTransfers += gw.transfers.length;
      if (gw.hitCost < 0) hitGws++;
    });

    this.bestTransferGwImpact = bestImpact === -Infinity ? 0 : bestImpact;
    this.bestTransferGw = bestGw;
    this.worstTransferGwImpact = worstImpact === Infinity ? 0 : worstImpact;
    this.worstTransferGw = worstGw;
    this.totalTransfersMade = totalTransfers;
    this.hitGws = hitGws;
  }

  /**
   * Builds shared Chart.js bar options for a transfer impact chart.
   *
   * @param datasetLabel - The label shown in the tooltip for the dataset.
   * @param alwaysNegative - When true, the datalabel always prepends a minus sign (used for hit costs stored as absolute values).
   * @returns Bar chart options configured for positive/negative transfer impact display.
   */
  private buildTransferBarOptions(datasetLabel: string, alwaysNegative: boolean): ChartConfiguration<'bar'>['options'] {
    return {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        datalabels: {
          display: true,
          anchor: 'center',
          align: 'center',
          font: { size: 10, weight: 'bold' },
          color: '#fff',
          formatter: (value: number) => {
            if (value === 0) return '';
            return alwaysNegative ? `-${value}` : `${value > 0 ? '+' : ''}${value}`;
          }
        },
        tooltip: {
          callbacks: {
            label: (item) => ` ${datasetLabel}: ${Number(item.raw) > 0 ? '+' : ''}${item.raw} pts`
          }
        }
      },
      scales: {
        x: { ticks: { color: CHART_COLORS.ui.axisLabel }, grid: { color: CHART_COLORS.ui.gridLine } },
        y: { ticks: { color: CHART_COLORS.ui.axisLabel }, grid: { color: CHART_COLORS.ui.gridLine } }
      }
    };
  }

  /**
   * Returns the defensive contribution threshold for awarding defensive points.
   * FPL scoring: 2 points per 10 defensive contributions for DEF,
   * 2 points per 12 defensive contributions for MID/FWD.
   * Returns {@code null} for GKP, who do not earn defensive contribution points.
   *
   * @param position - The player's position string.
   * @returns The threshold (10 for DEF, 12 for MID/FWD), or null.
   */
  private getDefensiveContributionThreshold(position: string): number | null {
    if (position === Position.DEF) return 10;
    if (position === Position.MID || position === Position.FWD) return 12;
    return null;
  }

  /**
   * Returns the display label for a position including its abbreviation,
   * e.g. "Goalkeepers (GKP)".
   *
   * @param position - The position key from {@link Position}.
   */
  private getPositionDisplayLabel(position: string): string {
    const baseLabel = this.positionDisplayNames[position] ?? position;
    return `${baseLabel} (${position})`;
  }

  /**
   * Returns the FPL goal scoring points for the given position.
   *
   * @param position - The position key from {@link Position}.
   */
  private getGoalPoints(position: string): number {
    if (position === Position.GKP || position === Position.DEF) return 6;
    if (position === Position.MID) return 5;
    return 4;
  }

  /**
   * Returns the FPL clean sheet points for the given position.
   *
   * @param position - The position key from {@link Position}.
   */
  private getCleanSheetPoints(position: string): number {
    if (position === Position.GKP || position === Position.DEF) return 4;
    if (position === Position.MID) return 1;
    return 0;
  }

  /**
   * Prepares the formation avg-points doughnut, frequency doughnut, and total-points bar chart.
   * Derives the formation per GW from intended starters (not benched), then aggregates
   * total GW points per formation to compute averages and totals.
   * Sorted by average points descending so the best-performing formation appears first.
   */
  private prepareFormationCharts(): void {
    const formationPointsMap = this.computeFormationPointsMap();
    const sorted = Array.from(formationPointsMap.entries())
      .sort(([, a], [, b]) => {
        const avgA = a.reduce((sum, pts) => sum + pts, 0) / a.length;
        const avgB = b.reduce((sum, pts) => sum + pts, 0) / b.length;
        return avgB - avgA;
      });

    const formationColors = [CHART_COLORS.primary, CHART_COLORS.gold, CHART_COLORS.teal, CHART_COLORS.pink, CHART_COLORS.success, CHART_COLORS.danger];
    const labels    = sorted.map(([formation]) => formation);
    const avgPoints = sorted.map(([, points]) => Math.round(points.reduce((sum, p) => sum + p, 0) / points.length * 10) / 10);
    const counts    = sorted.map(([, points]) => points.length);
    const colors    = sorted.map((_, index) => formationColors[index % formationColors.length]);

    this.formationPointsChart    = { labels, datasets: [{ data: avgPoints, backgroundColor: colors }] };
    this.formationFrequencyChart = { labels: labels.map((f, i) => `${f}  (${counts[i]} GWs)`), datasets: [{ data: counts, backgroundColor: colors }] };
    this.formationGwPointsChart  = this.buildFormationTotalPointsChart(labels, colors, formationPointsMap);

    const bestIndex = avgPoints.indexOf(Math.max(...avgPoints));
    this.formationSummary = {
      mostUsed: labels.reduce((best, label, index) => counts[index] > counts[labels.indexOf(best)] ? label : best, labels[0] ?? '-'),
      mostUsedCount: Math.max(...counts, 0),
      bestAvg: labels[bestIndex] ?? '-',
      bestAvgPts: avgPoints[bestIndex] ?? 0
    };
  }

  /**
   * Builds a total-points bar chart with one bar per formation.
   * Each bar represents the sum of all GW points scored while that formation was in use.
   *
   * @param labels - Formation labels in display order.
   * @param colors - Corresponding chart colors for each formation.
   * @param formationPointsMap - Map of formation to per-GW points array.
   * @returns Bar chart data with one bar per formation.
   */
  private buildFormationTotalPointsChart(
    labels: string[],
    colors: string[],
    formationPointsMap: Map<string, number[]>
  ): ChartConfiguration<'bar'>['data'] {
    const totals = labels.map(formation =>
      (formationPointsMap.get(formation) ?? []).reduce((sum, pts) => sum + pts, 0)
    );
    return {
      labels,
      datasets: [{ data: totals, backgroundColor: colors, borderRadius: 4 }]
    };
  }

  /**
   * Builds a map of formation string (e.g. "4-3-3") to an array of total GW points
   * scored in each gameweek that formation was played.
   *
   * @returns Map keyed by formation with per-GW point totals as values.
   */
  private computeFormationPointsMap(): Map<string, number[]> {
    const map = new Map<string, number[]>();
    for (let gw = 1; gw <= this.user.currentGameWeek; gw++) {
      const formation = this.deriveFormationForGw(gw);
      if (!formation) continue;
      if (!map.has(formation)) map.set(formation, []);
      map.get(formation)!.push(this.computeGwTotalPoints(gw));
    }
    return map;
  }

  /**
   * Derives the formation string for a given gameweek from the intended starting XI.
   * Returns `null` if the outfield starter count is not exactly 10 (incomplete data).
   *
   * @param gameWeek - The gameweek number to derive a formation for.
   * @returns A formation string like `"4-3-3"`, or `null` if data is incomplete.
   */
  private deriveFormationForGw(gameWeek: number): string | null {
    const count = (position: string) =>
      this.user.players.filter(p => p.position === position &&
        p.performances.some(perf => perf.gameWeek === gameWeek && perf.wasInMyTeam && !perf.wasBenched)
      ).length;

    const def = count(Position.DEF);
    const mid = count(Position.MID);
    const fwd = count(Position.FWD);
    return def + mid + fwd === 10 ? `${def}-${mid}-${fwd}` : null;
  }

  /**
   * Computes the total points scored by the team in a single gameweek,
   * including captain multiplier and manager points.
   *
   * @param gameWeek - The gameweek number to calculate total points for.
   * @returns The total points scored that gameweek.
   */
  private computeGwTotalPoints(gameWeek: number): number {
    let total = 0;
    this.user.players.forEach(player => {
      const perf = player.performances.find(p => p.gameWeek === gameWeek && p.wasInMyTeam);
      if (!perf) return;
      if (perf.multiplier > 0) total += perf.points * perf.multiplier;
      if (player.position === Position.Manager && perf.wasBenched) total += perf.points;
    });
    return total;
  }

  /**
   * Formats a doughnut/pie slice value as a percentage of the total dataset.
   * Used as the shared `datalabels.formatter` for position breakdown charts.
   *
   * @param value - The slice value to format.
   * @param context - The Chart.js datalabels context containing dataset info.
   * @returns A percentage string like `"34%"`, or `"0%"` if total is zero.
   */
  private formatDoughnutPercentLabel(value: number, context: unknown): string {
    const chartContext = context as DoughnutLabelContext;
    const dataValues = chartContext.dataset?.data ?? [];
    const total = dataValues.reduce((sum, current) => sum + (Number(current) || 0), 0);
    return total > 0 ? `${((value / total) * 100).toFixed(0)}%` : '0%';
  }

  /**
   * Accumulates total, captain, and bench point contributions for a single player
   * into the provided pre-allocated arrays.
   *
   * @param player - The player whose performances to aggregate.
   * @param totalPoints - Running total points array indexed by gameweek.
   * @param captainPoints - Running captain points array indexed by gameweek.
   * @param benchPoints - Running bench points array indexed by gameweek.
   * @param gameWeekCount - Upper bound for valid gameweek indices.
   */
  private accumulatePlayerPoints(
    player: UserInfo['players'][number],
    totalPoints: number[],
    captainPoints: number[],
    benchPoints: number[],
    gameWeekCount: number
  ): void {
    player.performances.forEach(performance => {
      const index = performance.gameWeek - 1;
      if (index < 0 || index >= gameWeekCount) return;
      const { points, wasInMyTeam, wasBenched } = performance;
      if (wasInMyTeam && performance.multiplier > 0) totalPoints[index] += points * performance.multiplier;
      if (player.position === Position.Manager && wasInMyTeam && wasBenched) totalPoints[index] += points;
      // multiplier > 1 covers: captain played, TC played, VC took over (captain/TC didn't play)
      if (performance.multiplier > 1 && wasInMyTeam && !wasBenched) captainPoints[index] += points * performance.multiplier;
      if (wasBenched && performance.multiplier === 0) benchPoints[index] += points;
    });
  }

  /**
   * Converts a raw data array into either a per-gameweek or cumulative series.
   *
   * @param rawData - The per-gameweek values to transform.
   * @param mode - `'gw'` returns the data as-is; `'cumulative'` returns a running total.
   */
  private computeSeriesData(rawData: number[], mode: 'gw' | 'cumulative'): number[] {
    if (mode !== 'cumulative') return [...rawData];
    let running = 0;
    return rawData.map(value => { running += value; return running; });
  }

  /**
   * Prepares the formation loss bar chart and summary KPIs from the backend-computed
   * per-GW optimal lineup data.
   */
  private prepareFormationLossChart(): void {
    const loss = this.user.formationLoss ?? [];
    this.formationLossData = loss;

    const labels = loss.map(item => `GW${item.gameWeek}`);
    const pointsLost = loss.map(item => item.pointsLost);
    const colors = pointsLost.map(value => value > 0 ? CHART_COLORS.danger : CHART_COLORS.success);

    this.formationLossChart = {
      labels,
      datasets: [{
        data: pointsLost,
        backgroundColor: colors,
        borderRadius: 4,
        label: 'Points Lost'
      }]
    };

    this.formationLossSummary = this.computeFormationLossSummary(loss);
  }

  /**
   * Computes summary KPIs from the formation loss data.
   *
   * @param loss - The per-GW formation loss records.
   * @returns Summary object with total lost, worst GW, and optimal GW count.
   */
  private computeFormationLossSummary(loss: GwFormationLoss[]): typeof this.formationLossSummary {
    if (loss.length === 0) return { totalLost: 0, worstGw: 0, worstGwLoss: 0, optimalGws: 0 };

    const totalLost = loss.reduce((sum, item) => sum + item.pointsLost, 0);
    const worst = loss.reduce((max, item) => item.pointsLost > max.pointsLost ? item : max, loss[0]);
    const optimalGws = loss.filter(item => item.pointsLost === 0).length;

    return { totalLost, worstGw: worst.gameWeek, worstGwLoss: worst.pointsLost, optimalGws };
  }

  /**
   * Builds the Chart.js options for the formation loss bar chart.
   * The tooltip shows the formation change and player swaps for each GW.
   *
   * @returns Bar chart options with custom tooltip callbacks.
   */
  private buildFormationLossOptions(): ChartConfiguration<'bar'>['options'] {
    return {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        datalabels: {
          color: CHART_COLORS.ui.white,
          font: { size: 10, weight: 'bold' },
          anchor: 'end',
          align: 'start',
          formatter: (value: number) => value > 0 ? `-${value}` : ''
        },
        tooltip: {
          callbacks: {
            title: (items) => `GW${this.formationLossData[items[0]?.dataIndex]?.gameWeek ?? ''}`,
            label: (item) => this.buildFormationLossTooltip(item.dataIndex)
          }
        }
      },
      scales: {
        x: { ticks: { color: CHART_COLORS.ui.axisLabel }, grid: { display: false } },
        y: {
          beginAtZero: true,
          ticks: { color: CHART_COLORS.ui.axisLabel },
          grid: { color: CHART_COLORS.ui.gridLine }
        }
      }
    };
  }

  /**
   * Builds the tooltip body lines for a single GW's formation loss entry.
   *
   * @param dataIndex - The chart data index corresponding to the hovered bar.
   * @returns Array of tooltip lines.
   */
  private buildFormationLossTooltip(dataIndex: number): string[] {
    const item = this.formationLossData[dataIndex];
    if (!item) return [];

    const lines: string[] = [
      ` Points lost: ${item.pointsLost}`,
      ` Actual: ${item.actualPoints} pts (${item.actualFormation})`,
      ` Optimal: ${item.optimalPoints} pts (${item.optimalFormation})`,
    ];
    if (item.playersToStart.length > 0) {
      lines.push(` Should start: ${item.playersToStart.join(', ')}`);
    }
    if (item.playersToBench.length > 0) {
      lines.push(` Should bench: ${item.playersToBench.join(', ')}`);
    }
    return lines;
  }
}
