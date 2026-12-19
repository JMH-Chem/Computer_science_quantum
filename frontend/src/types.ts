export interface Atom {
  symbol: string;
  position: number[];
}
export type Domain = "molecule" | "crystal";
export type Method =
  | "HF"
  | "DFT"
  | "MP2"
  | "CCSD"
  | "CCSD(T)"
  | "CISD"
  | "FCI"
  | "CASCI"
  | "CASSCF"
  | "NEVPT2";
export const CORRELATED_METHODS: Method[] = [
  "MP2",
  "CCSD",
  "CCSD(T)",
  "CISD",
  "FCI",
  "CASCI",
  "CASSCF",
  "NEVPT2",
];
export type Task =
  | "single_point"
  | "optimize"
  | "tda"
  | "tddft"
  | "tdhf"
  | "frequencies"
  | "eomccsd"
  | "bands"
  | "educational_rhf"
  | "transition_state"
  | "irc"
  | "emission"
  | "population"
  | "analysis"
  | "pes_scan"
  | "phonons"
  | "cell_optimize"
  | "molecular_dynamics"
  | "volume";
export type ScanCoordinate = "distance" | "angle" | "dihedral";
export interface ScanInput {
  coordinate: ScanCoordinate;
  atom_indices: number[];
  targets: number[];
}
export interface ScanResult {
  coordinate: ScanCoordinate;
  atom_indices: number[];
  unit: "angstrom" | "degree";
  points: {
    target: number;
    actual: number | null;
    converged: boolean;
    energy_hartree: number | null;
    relative_energy_kcal_mol: number | null;
    atoms?: Atom[] | null;
    gradient_evaluations: number;
    warning?: string | null;
  }[];
  sampled_span_kcal_mol: number | null;
  closed_periodic: boolean;
  targets: number[];
  closure_error_kcal_mol: number | null;
  closure_rmsd_angstrom?: number | null;
  extrema: {
    kind: "minimum" | "maximum";
    point_index: number;
    target: number;
    relative_energy_kcal_mol: number;
  }[];
  barriers: {
    minimum_index: number;
    maximum_index: number;
    height_kcal_mol: number;
  }[];
}
export interface TstResult {
  wigner?: boolean;
  wigner_crossover_kelvin?: number;
  qrrho_cutoff_cm1?: number;
  computed: boolean;
  reason?: string | null;
  warnings?: string[];
  model: string;
  pressure_pa: number;
  rows: {
    temperature_kelvin: number;
    origin: "forward" | "backward";
    activation_gibbs_kj_mol: number;
    reaction_gibbs_kj_mol: number;
    wigner_factor?: number;
    wigner_rate_s_inverse?: number | null;
    wigner_below_crossover?: boolean;
    rate_s_inverse: number | null;
    log_rate_s_inverse: number;
    endpoint_gibbs_hartree: number;
    ts_gibbs_hartree: number;
  }[];
}
export interface VolumeRequest {
  kind: "density" | "orbital" | "nto_hole" | "nto_particle";
  index: number;
  spin: number;
  grid: number;
}
export interface Spec {
  name: string;
  domain: Domain;
  task: Task;
  atoms: Atom[];
  lattice: number[][] | null;
  charge: number;
  spin: number;
  method: Method;
  basis: string | Record<string, string>;
  ecp: string | Record<string, string> | null;
  functional: string;
  restricted: boolean;
  kmesh: number[];
  pseudo: string;
  grid_level: number;
  mesh: number[];
  max_cycle: number;
  conv_tol: number;
  nstates: number;
  max_steps: number;
  threads: number;
  memory_mb: number;
  band_points: number;
  frozen_orbitals?: number;
  active_electrons?: number;
  active_orbitals?: number;
  analysis?: import("./Analysis").AnalysisOptions;
  emission?: import("./Emission").EmissionOptions;
  population?: import("./Population").PopulationOptions;
  qrrho_cutoff_cm1?: number;
  isotope_mass_numbers?: number[];
  tst_wigner?: boolean;
  qe_relativistic?: import("./QeRelativistic").QeRelativisticOptions;
  optical_dielectric?: boolean;
  phonon_supercell?: number;
  pes_scan?: ScanInput | null;
  tst_temperatures_kelvin?: number[] | null;
  phonon_displacement_angstrom?: number | null;
  qe_starting_magnetizations?: number[] | null;
  raman_activities?: boolean;
  raman_field_au?: number;
  raman_step_bohr_sqrt_amu?: number;
  ir_intensities?: boolean;
  temperature_kelvin?: number;
  pressure_pa?: number;
  parent_job_id?: string | null;
  volume?: VolumeRequest | null;
  solvent?: "water" | "methanol" | "acetonitrile" | "toluene" | null;
  dispersion?: "d3bj" | null;
  crystal_engine?: "pyscf" | "espresso";
  qe_ecutwfc_ry?: number | null;
  qe_ecutrho_ry?: number | null;
  qe_smearing_ev?: number | null;
  qe_md_steps?: number | null;
  qe_md_timestep_fs?: number | null;
}
export interface Example {
  id: string;
  title: string;
  description: string;
  spec: Spec;
}
export interface Iteration {
  iteration: number;
  energy_hartree: number;
  delta_energy?: number;
  gradient_norm?: number;
  density_change?: number;
  optimization_step?: number;
}
export interface OptimizationStep {
  gradient_norm?: number;
  dispersion_energy_hartree?: number;
  polarization_energy_hartree?: number;
  energy_before_dispersion_hartree?: number;
  step: number;
  energy_hartree: number;
  atoms: Atom[];
  lattice?: number[][];
}
export interface Excitation {
  converged?: boolean;
  state: number;
  energy_ev: number;
  oscillator_strength: number;
  nto_weights?: number[];
  symmetry?: string | null;
  symmetry_group?: string | null;
  residual_norm?: number | null;
}
export interface RootSearch {
  strategy: string;
  group: string | null;
  complete: boolean;
  scope: string;
  blocks: Record<string, unknown>[];
}
export interface Result {
  converged: boolean;
  scf_converged?: boolean;
  energy_hartree?: number;
  elapsed_seconds?: number;
  peak_memory_mb?: number;
  atoms?: Atom[];
  lattice?: number[][] | null;
  engine?: { name: string; version: string };
  orbital_energies_hartree?: (number | null)[] | (number | null)[][];
  occupations?: number[] | number[][];
  dipole_debye?: number[];
  reference_energy_hartree?: number;
  correlation_energy_hartree?: number;
  density_reference?: string;
  orbital_reference?: string;
  dipole_reference?: string;
  correlation?: CorrelationResult;
  eom?: EOMResult;
  properties?: MolecularProperties;
  vibrations?: VibrationalResult;
  analysis?: import("./Analysis").AnalysisResult;
  emission?: import("./Emission").EmissionResult;
  population?: import("./Population").PopulationResult;
  pes_scan?: ScanResult;
  phonons?: {
    dispersion?: import("./PhononDispersion").PhononDispersion;
    q_fractional: number[];
    displacement_angstrom: number;
    frequencies_cm1: number[];
    raw_frequencies_cm1: number[];
    reference_max_force_ev_angstrom: number;
    stationary: boolean;
    acoustic_sum_rule: string;
  };
  magnetism?: {
    total_magnetization_mu_b: number;
    absolute_magnetization_mu_b: number;
    magnetization_mu_b_per_atom: number;
    starting_fractions: number[];
    nspin: number;
  };
  optical_dielectric?: import("./OpticalDielectric").OpticalDielectric;
  qe_relativistic?: import("./QeRelativistic").QeRelativisticResult;
  sampled_pdos?: import("./ProjectedDOS").ProjectedDOS;
  sampled_dos?: SampledDOS;
  sampled_dos_unavailable_reason?: string;
  crystal_properties?: CrystalProperties;
  sampled_band_edges?: SampledBandEdges;
  sampled_scf_gap_ev?: number;
  excitations?: Excitation[];
  optimization?: OptimizationStep[];
  artifact?: string;
  warnings?: string[];
  bands?: {
    distance: number[];
    break_indices?: number[];
    n_occupied?: number;
    energies_ev: (number | null)[][];
    retained_bands_per_kpoint?: number[];
    labels: { distance: number; label: string }[];
    reference: string;
    gap_ev?: number;
    path?: string;
    kpoints_scaled?: number[][];
  };
  education?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
  [key: string]: unknown;
}
export interface Job {
  id: string;
  name?: string;
  status: string;
  spec: Spec;
  result?: Result | null;
  error?: string | null;
  created_at?: string;
  updated_at?: string;
}
export interface CorrelationIteration {
  iteration: number;
  energy_hartree: number;
  delta_energy?: number;
  residual_norm?: number;
  stage?: string;
}
export interface EOMResult {
  reference: string;
  spin: string;
  converged: boolean;
  states: {
    state: number;
    energy_ev: number;
    converged: boolean;
    residual_norm: number;
    symmetry?: string | null;
    symmetry_group?: string | null;
  }[];
  root_search?: RootSearch;
  requested_states: number;
  residual_tolerance: number;
  wavefunction_artifact: string;
  notes: string[];
}
export interface CorrelationResult {
  method: string;
  reference: string;
  converged: boolean;
  reference_energy_hartree: number;
  total_energy_hartree: number;
  correlation_energy_hartree: number;
  frozen_orbitals: number;
  active_space: {
    electrons: number;
    orbitals: number;
    core_orbitals: number;
    initial_orbital_indices_1based?: number[];
  } | null;
  diagnostics: Record<string, unknown>;
  natural_occupations?: number[];
  natural_occupations_space?: string;
  iterations: CorrelationIteration[];
}
export interface MolecularProperties {
  reference_model: string;
  mulliken_charges: number[];
  lowdin_charges: number[];
  dipole_debye: number[];
  dipole_magnitude_debye: number;
  spin_square?: number;
  spin_multiplicity?: number;
  units: { charges: string; dipole: string };
  warnings: string[];
}
export interface VibrationalMode {
  index: number;
  frequency_cm1: number;
  imaginary: boolean;
  reduced_mass_amu: number;
  displacements: number[][];
  ir_intensity_km_mol: number | null;
  raman_activity_a4_amu?: number | null;
}
export interface VibrationalResult {
  converged: boolean;
  frequencies_cm1: number[];
  modes: VibrationalMode[];
  masses_amu: number[];
  rotor_type?: string;
  isotope_mass_numbers?: number[];
  reference_frequencies_cm1?: number[];
  gradient_max_hartree_per_bohr: number;
  stationary: boolean;
  stationarity_threshold_hartree_per_bohr: number;
  imaginary_modes: number;
  zero_point_energy_hartree: number | null;
  thermochemistry: null | {
    model: string;
    temperature_kelvin: number;
    pressure_pa: number;
    internal_energy_hartree: number;
    enthalpy_hartree: number;
    gibbs_energy_hartree: number;
    entropy_hartree_per_kelvin: number;
    heat_capacity_cv_hartree_per_kelvin: number;
    heat_capacity_cp_hartree_per_kelvin: number;
    rotational_symmetry_number: number;
    point_group?: string;
    qrrho_cutoff_cm1?: number;
    rrho_gibbs_energy_hartree?: number;
    frequency_scaling_factor: number;
  };
  raman?: {
    requested: boolean;
    computed: boolean;
    field_au: number;
    normal_step_bohr_sqrt_amu: number;
    static_polarizability_au: number[][] | null;
    isotropic_polarizability_au: number | null;
    field_scf_count: number;
    error?: string | null;
  };
  ir: {
    requested: boolean;
    computed: boolean;
    finite_difference_step_bohr: number;
    displaced_calculations: number;
  };
  warnings: string[];
  artifacts: string[];
}
export interface SampledDOS {
  energy_ev: number[];
  density_states_per_ev: number[];
  occupied_density_states_per_ev: number[];
  width_ev: number;
  kpoint_count: number;
  spin_degeneracy: number;
  kpoint_weights: number[];
  reference: string;
  reference_energy_hartree: number;
  state_integral: number;
  expected_states: number;
  electron_integral: number;
  expected_electrons: number;
  grid_point_count?: number;
  grid_extended?: boolean;
  units: string;
  broadening: string;
  sample: string;
  limitations: string[];
}
export interface CrystalProperties {
  energy_per_atom_hartree: number;
  volume_angstrom3: number;
  density_g_cm3: number;
  atom_count: number;
  mass_convention: string;
}
export interface SampledBandEdges {
  sample: string;
  scf_mesh?: SampledBandEdges;
  example_note?: string;
  indirect_gap_ev: number;
  direct_gap_ev: number;
  vbm: {
    energy_hartree: number;
    energy_ev: number;
    kpoint_scaled: number[];
    source: string;
    index: number;
    band_index: number;
  };
  cbm: {
    energy_hartree: number;
    energy_ev: number;
    kpoint_scaled: number[];
    source: string;
    index: number;
    band_index: number;
  };
  direct_gap_location: {
    kpoint_scaled: number[];
    source: string;
    index: number;
  };
  classification: string;
  reference: string;
  gap_kind: string;
}
export interface JobEvent {
  seq: number;
  type: string;
  data: Record<string, unknown>;
  timestamp?: string;
}
export interface CatalogItem {
  name?: string;
  id?: string;
  label?: string;
  description?: string;
  status?: string;
  family?: string;
  [key: string]: unknown;
}
export interface Lesson {
  id?: string;
  title: string;
  body?: string;
  content?: string;
  source?: string;
  url?: string;
  [key: string]: unknown;
}
export interface Catalog {
  functionals: (string | CatalogItem)[];
  bases: (string | CatalogItem)[];
  methods: (string | CatalogItem)[];
  lessons: Lesson[];
  research?: { espresso: { available: boolean; reason?: string | null } };
}
export const TERMINAL = new Set([
  "succeeded",
  "unconverged",
  "failed",
  "cancelled",
  "interrupted",
]);
export const defaultSpec: Spec = {
  name: "H₂ · 첫 SCF 계산",
  domain: "molecule",
  task: "single_point",
  atoms: [
    { symbol: "H", position: [0, 0, 0] },
    { symbol: "H", position: [0, 0, 0.74] },
  ],
  lattice: null,
  charge: 0,
  spin: 0,
  method: "HF",
  basis: "sto-3g",
  ecp: null,
  functional: "PBE",
  restricted: true,
  kmesh: [1, 1, 1],
  pseudo: "gth-pbe",
  grid_level: 2,
  mesh: [15, 15, 15],
  max_cycle: 80,
  conv_tol: 1e-9,
  nstates: 5,
  max_steps: 50,
  threads: 2,
  memory_mb: 2000,
  band_points: 40,
  frozen_orbitals: 0,
  active_electrons: 2,
  active_orbitals: 2,
  ir_intensities: false,
  temperature_kelvin: 298.15,
  pressure_pa: 101325,
};
export const statusLabels: Record<string, string> = {
  queued: "대기 중",
  running: "계산 중",
  succeeded: "수렴 완료",
  unconverged: "미수렴",
  failed: "실패",
  cancelled: "취소됨",
  interrupted: "중단됨",
};
export const taskLabels: Record<string, string> = {
  single_point: "단일점 에너지",
  optimize: "구조 최적화",
  tda: "TDA · 여기 상태",
  tddft: "TDDFT · 여기 상태",
  tdhf: "TDHF · HF 여기 상태",
  frequencies: "진동수 · 조화 진동 분석",
  eomccsd: "EOM-CCSD · singlet 여기 상태",
  bands: "밴드 구조",
  educational_rhf: "교육용 RHF",
  transition_state: "전이상태 최적화",
  irc: "고유반응좌표 · IRC",
  emission: "흡수 · 방출 및 들뜬상태 최적화",
  population: "컨포머 열평형 점유율",
  analysis: "정밀 분석 · 수렴성 및 물성",
  pes_scan: "구속 최적화 · PES 스캔",
  phonons: "Γ점 포논 · 결정 진동",
  cell_optimize: "결정 셀 최적화",
  molecular_dynamics: "결정 분자 동역학",
  volume: "3D 격자 생성",
};
export const atomText = (atoms: Atom[]) =>
  atoms
    .map(
      (a) => `${a.symbol}  ${a.position.map((n) => n.toFixed(6)).join("  ")}`,
    )
    .join("\n");
export const xyzText = (atoms: Atom[]) =>
  `${atoms.length}\nQuantum Lab · Angstrom\n${atomText(atoms)}\n`;
export const itemName = (item: string | CatalogItem) =>
  typeof item === "string"
    ? item
    : String(item.name ?? item.id ?? item.label ?? "");
