import { ChangeDetectionStrategy, ChangeDetectorRef, Component, OnDestroy, OnInit } from '@angular/core';
import { Player, Position } from '../../../core/models/player.model';
import { TeamService } from '../../../core/services/team.service';
import { ActivatedRoute } from '@angular/router';
import { forkJoin, Subject } from 'rxjs';
import { switchMap, takeUntil } from 'rxjs/operators';
import { GameWeekPerformance } from '../../../core/models/game-week-performance.model';
import { TeamChartData, UserInfo, UserTeamSummary } from '../../../core/models/UserInfo.model';
import { TransferImpact } from '../../../core/models/transfer-impact.model';
import { DreamTeam, DreamTeamResult } from '../../../core/models/dream-team.model';
import { PlayerDetailsComponent } from '../player-details/player-details.component';
import { ComparePlayersComponent } from '../../compare-players/compare-players.component';
import { CompareTeamsComponent } from '../../compare-teams/compare-teams.component';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { SharedService } from '../../../shared/shared.service';
import { LoaderService } from '../../../core/loader.service';

@Component({
  selector: 'app-team-players',
  templateUrl: './team-players.component.html',
  styleUrls: ['./team-players.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class TeamPlayersComponent implements OnInit, OnDestroy {
  transferImpact: TransferImpact | null = null;
  isDreamTeamLoading = false;
  isChartDataLoading = false;
  dreamTeam: DreamTeam | null = null;
  gameWeekDreamTeam: DreamTeamResult | null = null;
  private requestedGameWeek = 0;
  showOwnedOnly = false;
  selectedTabIndex = 0;
  isLoading = true;
  players: Player[] = [];
  user?: UserInfo;

  readonly displayedColumns: string[] = ['photo', 'name', 'position', 'avgPoints', 'timesSelected', 'timesCaptained', 'timesViceCaptained', 'benchPoints', 'timesOnBench', 'playedPoints', 'totalPointsForTeam', 'compare'];

  readonly Position = Position;

  /** Index of the "vs Dream Team" tab. */
  private readonly dreamTeamTabIndex = 2;

  private destroy$ = new Subject<void>();

  /**
   * Returns the filtered player list based on the current ownership filter.
   * When `showOwnedOnly` is true, only players in the current gameweek squad are shown.
   */
  get filteredPlayers(): Player[] {
    if (!this.showOwnedOnly) return this.players;
    const currentGw = this.user?.currentGameWeek ?? 0;
    return this.players.filter(player =>
      player.performances.some(performance => performance.gameWeek === currentGw)
    );
  }

  /**
   * Returns true if the player has a performance record for the current gameweek,
   * meaning they are still part of the active squad.
   *
   * @param player - The player to check.
   * @returns Whether the player is in the current gameweek squad.
   */
  public isPlayerInCurrentSquad(player: Player): boolean {
    const currentGw = this.user?.currentGameWeek ?? 0;
    return player.performances.some(performance => performance.gameWeek === currentGw);
  }

  constructor(
    private readonly sharedService: SharedService,
    private readonly loaderService: LoaderService,
    private readonly teamService: TeamService,
    private readonly cdr: ChangeDetectorRef,
    private readonly route: ActivatedRoute,
    private readonly snackBar: MatSnackBar,
    private readonly dialog: MatDialog,
  ) {}

  /** TrackBy function for the player list, keyed by player code. */
  trackByPlayerCode(_index: number, player: Player): number { return player.code; }

  /**
   * Handles tab selection changes. Lazily loads the dream team data when
   * the "vs Dream Team" tab is selected for the first time.
   *
   * @param tabIndex - The index of the newly selected tab.
   */
  onTabChange(tabIndex: number): void {
    if (tabIndex === this.dreamTeamTabIndex && !this.dreamTeam && !this.isDreamTeamLoading) {
      this.loadDreamTeam();
    }
  }

  public ngOnInit(): void {
    this.route.paramMap.pipe(takeUntil(this.destroy$)).subscribe(params => {
      const teamId = params.get('id');
      if (teamId) {
        this.loadTeamPlayers(+teamId);
      }
    });
  }

  public ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
  }

  /**
   * Returns a background color style object based on a player's average points and position.
   *
   * Average is calculated over active GWs with minutes played, capping captain multiplier at 2x.
   * Thresholds are position-aware:
   *
   * | Position | Green  | Yellow      | Red    |
   * |----------|--------|-------------|--------|
   * | GKP      | > 5    | > 3.5 ≤ 5  | ≤ 3.5  |
   * | DEF      | > 5.5  | > 3.5 ≤ 5.5| ≤ 3.5  |
   * | MID      | > 7    | > 4.5 ≤ 7  | ≤ 4.5  |
   * | FWD      | > 6.5  | > 4 ≤ 6.5  | ≤ 4    |
   * | Manager  | > 4.5  | > 3 ≤ 4.5  | ≤ 3    |
   *
   * @param avgPoints - The average points scored by the player.
   * @param position - The player's position string.
   * @returns An object representing the CSS `backgroundColor` style.
   */
  public getNameColorStyle(avgPoints: number, position: string): Record<string, string> {
    if (!avgPoints || avgPoints === 0) {
      return { backgroundColor: 'var(--color-avg-none)' };
    }

    const thresholds = this.getPositionThresholds(position);

    if (avgPoints > thresholds.green) {
      return { backgroundColor: 'var(--color-avg-good)' };
    } else if (avgPoints > thresholds.yellow) {
      return { backgroundColor: 'var(--color-avg-ok)' };
    } else {
      return { backgroundColor: 'var(--color-avg-bad)' };
    }
  }

  /**
   * Returns the green and yellow avg-points thresholds for a given position.
   *
   * @param position - The player's position string.
   * @returns An object with `green` and `yellow` threshold values.
   */
  private getPositionThresholds(position: string): { green: number; yellow: number } {
    switch (position) {
      case Position.GKP:     return { green: 5,   yellow: 3.5 };
      case Position.DEF:     return { green: 5.5, yellow: 3.5 };
      case Position.MID:     return { green: 7,   yellow: 4.5 };
      case Position.FWD:     return { green: 6.5, yellow: 4   };
      case Position.Manager: return { green: 4.5, yellow: 3   };
      default:               return { green: 5,   yellow: 3.5 };
    }
  }

  /**
   * Opens the player comparison dialog, pre-loading the given player as player A.
   *
   * @param player - The player to compare against others.
   */
  public openCompareDialog(player: Player): void {
    this.dialog.open(ComparePlayersComponent, {
      width: '95%',
      maxWidth: '900px',
      minHeight: '50vh',
      maxHeight: '90vh',
      data: { player },
      panelClass: 'custom-dialog-container',
      autoFocus: false,
    });
  }

  /**
   * Opens the player details dialog for the given player,
   * passing the current gameweek for missed-GW calculation.
   *
   * @param player - The player whose details to display.
   */
  public openPlayerDetails(player: Player): void {
    this.dialog.open(PlayerDetailsComponent, {
      width: '90%',
      maxWidth: '800px',
      maxHeight: '90vh',
      data: { player, currentGameWeek: this.user?.currentGameWeek ?? 0 },
      panelClass: 'custom-dialog-container',
      autoFocus: false,
      disableClose: false
    });
  }

  /**
   * Opens the compare teams dialog, pre-populating team 1 with the current user's FPL team ID.
   */
  public openCompareTeamsDialog(): void {
    this.dialog.open(CompareTeamsComponent, {
      width: '95%',
      maxWidth: '900px',
      maxHeight: '90vh',
      data: { team1Id: this.user?.fplTeamId },
      panelClass: 'custom-dialog-container',
      autoFocus: false,
    });
  }

  /**
   * Loads the dream team for the gameweek picked in the compare tab.
   * Responses for a gameweek that is no longer the latest request are ignored.
   *
   * @param gameWeek - The finished gameweek to load.
   */
  onGameWeekSelected(gameWeek: number): void {
    this.requestedGameWeek = gameWeek;
    this.gameWeekDreamTeam = null;
    this.cdr.markForCheck();
    this.teamService.getGameWeekDreamTeam(gameWeek).pipe(takeUntil(this.destroy$)).subscribe({
      next: (gameWeekDreamTeam) => {
        if (this.requestedGameWeek !== gameWeek) return;
        this.gameWeekDreamTeam = gameWeekDreamTeam;
        this.cdr.markForCheck();
      },
      error: () => {
        this.snackBar.open('Failed to load gameweek dream team.', 'Dismiss', {
          duration: 5000,
          panelClass: 'error-snackbar',
        });
      }
    });
  }

  /**
   * Fetches the dream team data from the service and stores it for the compare tab.
   */
  private loadDreamTeam(): void {
    this.isDreamTeamLoading = true;
    this.cdr.markForCheck();
    this.teamService.getDreamTeam().pipe(takeUntil(this.destroy$)).subscribe({
      next: (dreamTeam) => {
        this.dreamTeam = dreamTeam;
        this.isDreamTeamLoading = false;
        this.cdr.markForCheck();
      },
      error: () => {
        this.isDreamTeamLoading = false;
        this.cdr.markForCheck();
        this.snackBar.open('Failed to load dream team data.', 'Dismiss', {
          duration: 5000,
          panelClass: 'error-snackbar',
        });
      },
    });
  }

  /**
   * Loads the team summary and transfer impact for the given team ID.
   * Renders the summary card immediately, then kicks off the slower chart data request.
   *
   * @param teamId - The unique identifier of the team whose data should be loaded.
   */
  private loadTeamPlayers(teamId: number): void {
    this.isLoading = true;
    this.loaderService.show();
    this.teamService.syncUserTeam(teamId).pipe(
      switchMap(() => forkJoin({
        summary: this.teamService.getTeamSummary(teamId),
        transferImpact: this.teamService.getTransferImpact(teamId)
      })),
      takeUntil(this.destroy$)
    ).subscribe({
      next: ({ summary, transferImpact }) => {
        this.user = this.buildPartialUserInfo(summary);
        this.transferImpact = transferImpact;
        this.updateNavBarDetails(this.user);
        this.isLoading = false;
        this.loaderService.hide();
        this.cdr.markForCheck();
        this.loadChartData(teamId);
      },
      error: (err) => {
        this.isLoading = false;
        this.loaderService.hide();
        this.cdr.markForCheck();
        const message = err?.status === 0
          ? 'Could not reach the server. Please try again later.'
          : 'Failed to load team data. Please check the team ID and try again.';
        this.snackBar.open(message, 'Dismiss', {
          duration: 5000,
          panelClass: 'error-snackbar'
        });
      }
    });
  }

  /**
   * Fetches the full chart data (player histories, GW averages, formation loss) for the given team.
   * Called after the fast summary has already rendered the summary card.
   *
   * @param teamId - The FPL team ID to fetch chart data for.
   */
  private loadChartData(teamId: number): void {
    this.isChartDataLoading = true;
    this.cdr.markForCheck();
    this.teamService.getTeamChartData(teamId).pipe(takeUntil(this.destroy$)).subscribe({
      next: (chartData: TeamChartData) => {
        this.players = this.calculateCaptaincyStats(chartData.players);
        this.sortPlayersByPosition();
        this.enrichPlayerStats();
        this.user = {
          ...this.user!,
          players: chartData.players,
          gameWeekAverages: chartData.gameWeekAverages,
          gameWeekHighScores: chartData.gameWeekHighScores,
          formationLoss: chartData.formationLoss
        };
        this.isChartDataLoading = false;
        this.cdr.markForCheck();
      },
      error: () => {
        this.isChartDataLoading = false;
        this.cdr.markForCheck();
        this.snackBar.open('Failed to load chart data. Please try again.', 'Dismiss', {
          duration: 5000,
          panelClass: 'error-snackbar'
        });
      }
    });
  }

  /**
   * Builds a partial {@link UserInfo} from a {@link UserTeamSummary}.
   * Chart-specific fields are initialised to empty so the template can render immediately.
   *
   * @param summary - The lightweight summary returned by the fast endpoint.
   * @returns A {@link UserInfo} with summary fields populated and chart fields empty.
   */
  private buildPartialUserInfo(summary: UserTeamSummary): UserInfo {
    return {
      fplTeamId: summary.fplTeamId,
      name: summary.name,
      teamName: summary.teamName,
      region: summary.region,
      overallRank: summary.overallRank,
      totalPoints: summary.totalPoints,
      teamValue: summary.teamValue,
      bank: summary.bank,
      totalTransfers: summary.totalTransfers,
      currentGameWeek: summary.currentGameWeek,
      rankChange: summary.rankChange,
      rankHistory: summary.rankHistory,
      players: [],
      gameWeekAverages: {},
      gameWeekHighScores: {},
      formationLoss: []
    };
  }

  /**
   * Sorts the `players` array in-place based on their positions,
   * following a predefined order: Manager, Goalkeeper (GK), Defender (DEF), Midfielder (MID), Forward (FWD).
   *
   * Players with positions not listed in the order will be placed at the end.
   */
  private sortPlayersByPosition(): void {
    const positionOrder: string[] = [Position.GKP, Position.DEF, Position.MID, Position.FWD];
    this.players.sort((a: Player, b: Player) => {
      return positionOrder.indexOf(a.position) - positionOrder.indexOf(b.position);
    });
  }

  /**
   * Calculates and adds captaincy statistics to each player.
   *
   * For each player, it computes:
   * - `timesCaptained`: Number of times the player was captain.
   * - `timesViceCaptained`: Number of times the player was vice-captain.
   *
   * @param players - An array of `Player` objects to enrich with captaincy stats.
   * @returns A new array of `Player` objects including the added captaincy statistics.
   */
  private calculateCaptaincyStats(players: Player[]): Player[] {
    return players.map(player => {
      return {
        ...player,
        timesCaptained: this.countTimesCaptained(player.performances),
        timesViceCaptained: this.countTimesViceCaptained(player.performances)
      };
    });
  }

  /**
   * Counts the number of times a player was designated as captain
   * based on their gameWeek performances.
   *
   * @param performances - An array of gameWeek performance records.
   * @returns The number of times the player was captain.
   */
  private countTimesCaptained(performances: GameWeekPerformance[]): number {
    return performances.filter(perf => perf.wasCaptain).length;
  }

  /**
   * Counts the number of times a player was designated as vice-captain
   * based on their gameWeek performances.
   *
   * @param performances - An array of gameWeek performance records.
   * @returns The number of times the player was vice-captain.
   */
  private countTimesViceCaptained(performances: GameWeekPerformance[]): number {
    return performances.filter(perf => perf.wasViceCaptain).length;
  }

  /**
   * Enriches each player's statistics by calculating:
   *
   * - `timesSelected`: Number of times the player was selected in the team (not benched).
   * - `timesOnBench`: Number of times the player was selected but benched.
   * - `playedPoints`: Total points accumulated while the player was in the active team.
   * - `benchPoints`: Total points accumulated while the player was benched.
   *
   * Special handling is applied for players with the `'Manager'` position:
   * - For managers, `timesSelected` and `playedPoints` are calculated using benched performances instead.
   *
   * Updates the `players` array with the enriched data.
   */
  private enrichPlayerStats(): void {
    this.players = this.players.map(player => {
      const performances = player.performances;

      const isManager = player.position === Position.Manager;

      const selectedPerformances = performances.filter(p =>
        isManager
          ? p.wasInMyTeam && p.wasBenched
          : p.wasInMyTeam && p.multiplier > 0
      );

      const benchPerformances = performances.filter(
        p => p.wasInMyTeam && p.wasBenched && p.multiplier === 0
      );

      const timesSelected = selectedPerformances.length;
      const timesOnBench = performances.filter(p => p.wasInMyTeam && p.wasBenched).length;

      const playedPoints = selectedPerformances.reduce(
        (sum, p) => sum + p.points * (p.multiplier ?? 1), 0
      );

      const benchPoints = benchPerformances.reduce(
        (sum, p) => sum + p.points, 0
      );

      return {
        ...player,
        timesSelected,
        timesOnBench,
        benchPoints,
        playedPoints
      };
    });
  }

  /**
   * Updates the shared navigation bar with the loaded user's name, team name,
   * total points, and overall rank.
   *
   * @param user - The loaded user info to broadcast to the navbar.
   */
  private updateNavBarDetails(user: UserInfo): void {
    this.sharedService.updateUserName(user.name);
    this.sharedService.updateTeamName(user.teamName);
    this.sharedService.updateTotalPoints(user.totalPoints ?? 0);
    this.sharedService.updateOverallRank(user.overallRank ?? 0);
  }
}
