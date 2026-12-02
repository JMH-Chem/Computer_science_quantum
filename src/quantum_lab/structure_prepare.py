"""Prepare starting coordinates with seeded, single-threaded RDKit ETKDGv3.

Embedding prunes candidates within 0.25 Å heavy-atom RMSD. Optimize the whole
batch with MMFF94s, falling back to UFF when only UFF is fully parameterized.
Rank finite, converged candidates by force-field energy, then by embedding ID.
Relative energies use the lowest ranked candidate as the zero in kcal/mol.
"""
from __future__ import annotations

import hashlib
import json
from typing import Annotated, Literal

import numpy as np
from ase.data import atomic_numbers
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from .sdf_conformers import SDFPrepareInput, prepare_sdf

SEED = 72413
MAX_INPUT_ATOMS = 60
MAX_COORDINATE_ATOMS = 200
MAX_FORCE_FIELD_ITERATIONS = 500
_BOND_ORDERS = {"single": "SINGLE", "double": "DOUBLE", "triple": "TRIPLE", "aromatic": "AROMATIC"}

_COMMON = (
    ("water", "물", "O", ("h2o", "h₂o")),
    ("hydrogen", "수소", "[H][H]", ("h2", "h₂")),
    ("ammonia", "암모니아", "N", ("nh3", "nh₃")),
    ("ammonium", "암모늄", "[NH4+]", ("nh4+", "nh₄⁺")),
    ("carbon dioxide", "이산화탄소", "O=C=O", ("co2", "co₂")),
    ("methane", "메테인", "C", ("메탄", "ch4", "ch₄")),
    ("ethane", "에테인", "CC", ("에탄",)),
    ("ethylene", "에틸렌", "C=C", ("에텐", "ethene")),
    ("butane", "뷰테인", "CCCC", ("부탄", "n-butane")),
    ("methanol", "메탄올", "CO", ("메틸알코올",)),
    ("ethanol", "에탄올", "CCO", ("에틸알코올",)),
    ("formaldehyde", "포름알데히드", "C=O", ("메탄알", "methanal")),
    ("acetone", "아세톤", "CC(=O)C", ("propanone",)),
    ("acetic acid", "아세트산", "CC(=O)O", ("초산", "ethanoic acid")),
    ("benzene", "벤젠", "c1ccccc1", ()),
)


class StructurePreparationUnavailable(RuntimeError):
    """The local molecular structure engine could not be imported."""


class GraphAtom(BaseModel):
    model_config = ConfigDict(extra="forbid")
    symbol: str = Field(min_length=1, max_length=3)
    formal_charge: int = Field(default=0, ge=-20, le=20)
    explicit_hydrogens: int = Field(default=0, ge=0, le=8)
    no_implicit: bool = False

    @field_validator("symbol")
    @classmethod
    def element(cls, value: str) -> str:
        symbol = value.strip().capitalize()
        if symbol not in atomic_numbers or atomic_numbers[symbol] == 0:
            raise ValueError("실제 원소 기호를 입력하세요.")
        return symbol


class GraphBond(BaseModel):
    model_config = ConfigDict(extra="forbid")
    begin: int = Field(ge=0, lt=MAX_INPUT_ATOMS)
    end: int = Field(ge=0, lt=MAX_INPUT_ATOMS)
    order: Literal["single", "double", "triple", "aromatic"] = "single"


class StructurePrepareInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    format: Literal["name", "smiles", "graph"]
    content: str | None = Field(default=None, max_length=512)
    atoms: list[GraphAtom] = Field(default_factory=list, max_length=MAX_INPUT_ATOMS)
    bonds: list[GraphBond] = Field(default_factory=list, max_length=180)
    conformers: int = Field(default=1, ge=1, le=12)
    seed: int = Field(default=SEED, ge=0, le=2_147_483_647)

    @model_validator(mode="after")
    def check_input(self):
        if self.format == "graph":
            if not self.atoms or self.content is not None:
                raise ValueError("결합 편집 입력에는 원자와 결합만 지정하세요.")
        elif not self.content or not self.content.strip() or self.atoms or self.bonds:
            raise ValueError("분자 이름 또는 SMILES를 입력하세요.")
        return self


StructurePreparationInput = Annotated[StructurePrepareInput | SDFPrepareInput, Field(discriminator="format")]


def common_molecules() -> list[dict[str, str]]:
    return [{"name": name, "label": f"{label} · {name}"} for name, label, _, _ in _COMMON]


def _named_smiles(name: str) -> tuple[str, str]:
    key = " ".join(name.casefold().split())
    for canonical, label, smiles, aliases in _COMMON:
        if key in (canonical, label, *aliases):
            return label, smiles
    raise ValueError("내장 목록에서 이름을 찾을 수 없습니다. 목록의 이름이나 SMILES를 사용하세요.")


def _graph_molecule(body: StructurePrepareInput):
    from rdkit import Chem

    molecule = Chem.RWMol()
    for node in body.atoms:
        atom = Chem.Atom(node.symbol)
        atom.SetFormalCharge(node.formal_charge)
        atom.SetNumExplicitHs(node.explicit_hydrogens)
        atom.SetNoImplicit(node.no_implicit)
        molecule.AddAtom(atom)
    for bond in body.bonds:
        if max(bond.begin, bond.end) >= len(body.atoms) or bond.begin == bond.end:
            raise ValueError("결합은 서로 다른 원자 두 개를 연결해야 합니다.")
        if molecule.GetBondBetweenAtoms(bond.begin, bond.end) is not None:
            raise ValueError("한 원자 쌍에 결합을 한 번만 지정하세요.")
        molecule.AddBond(bond.begin, bond.end, getattr(Chem.BondType, _BOND_ORDERS[bond.order]))
        if bond.order == "aromatic":
            molecule.GetAtomWithIdx(bond.begin).SetIsAromatic(True)
            molecule.GetAtomWithIdx(bond.end).SetIsAromatic(True)
    result = molecule.GetMol()
    try:
        Chem.SanitizeMol(result)
    except (RuntimeError, ValueError) as exc:
        raise ValueError("원자의 원자가와 결합 차수를 확인하세요.") from exc
    return result


def _input_molecule(body: StructurePrepareInput):
    from rdkit import Chem

    if body.format == "graph":
        return "결합으로 만든 분자", _graph_molecule(body)
    content = (body.content or "").strip()
    name, smiles = _named_smiles(content) if body.format == "name" else (content[:120], content)
    params = Chem.SmilesParserParams()
    params.removeHs = False
    params.parseName = False
    params.allowCXSMILES = False
    molecule = Chem.MolFromSmiles(smiles, params)
    if molecule is None or not molecule.GetNumAtoms():
        raise ValueError("SMILES의 원소·괄호·결합을 확인하세요.")
    return name, molecule


def _graph_data(molecule) -> tuple[dict, bool]:
    from rdkit import Chem

    atoms = []
    bonds = []
    editable = True
    for atom in molecule.GetAtoms():
        atoms.append({"symbol": atom.GetSymbol(), "formal_charge": atom.GetFormalCharge(),
                      "explicit_hydrogens": atom.GetNumExplicitHs(), "no_implicit": atom.GetNoImplicit()})
        if atom.GetChiralTag() != Chem.ChiralType.CHI_UNSPECIFIED:
            editable = False
    for bond in molecule.GetBonds():
        order = str(bond.GetBondType()).lower()
        if order not in _BOND_ORDERS or bond.GetStereo() != Chem.BondStereo.STEREONONE:
            editable = False
        bonds.append({"begin": bond.GetBeginAtomIdx(), "end": bond.GetEndAtomIdx(), "order": order})
    return {"atoms": atoms, "bonds": bonds}, editable


def generated_sdf_records(preparation: dict, preview: dict, specs: list[dict]) -> list[list[str]]:
    """Use the original input's atom order and bonds with the stored job coordinates."""
    from rdkit import Chem

    _, molecule = _input_molecule(StructurePrepareInput.model_validate(preparation))
    graph, _ = _graph_data(molecule)
    if graph != preview["graph"] or Chem.MolToSmiles(molecule, isomericSmiles=True) != preview["smiles"]:
        raise ValueError("저장된 분자의 원자 순서와 결합을 확인할 수 없습니다.")
    molecule = Chem.AddHs(molecule)
    symbols = [atom.GetSymbol() for atom in molecule.GetAtoms()]
    conf_id = molecule.AddConformer(Chem.Conformer(len(symbols)))
    conformer = molecule.GetConformer(conf_id)
    conformer.Set3D(True)
    params = Chem.MolWriterParams()
    params.forceV3000 = True
    params.precision = 15
    records = []
    for spec in specs:
        atoms = spec["atoms"]
        if [atom["symbol"] for atom in atoms] != symbols:
            raise ValueError("SDF의 원자 순서가 저장된 계산 입력과 다릅니다.")
        for index, atom in enumerate(atoms):
            conformer.SetAtomPosition(index, atom["position"])
        title = "".join(char if char.isprintable() else " " for char in spec["name"])
        molecule.SetProp("_Name", title)
        records.append(Chem.MolToMolBlock(molecule, params, conf_id).rstrip("\n").split("\n"))
    return records


def _fingerprinted(preview: dict) -> dict:
    serialized = json.dumps(preview, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)
    return {**preview, "fingerprint": hashlib.sha256(serialized.encode()).hexdigest()}


def prepare_structure(body: StructurePreparationInput) -> dict:
    try:
        from rdkit import Chem, rdBase
        from rdkit.Chem import AllChem
    except ImportError as exc:
        raise StructurePreparationUnavailable("로컬 RDKit을 불러올 수 없습니다. 잠금 의존성을 설치하세요.") from exc
    if isinstance(body, SDFPrepareInput):
        return _fingerprinted(prepare_sdf(body, MAX_COORDINATE_ATOMS))

    name, molecule = _input_molecule(body)
    if molecule.GetNumAtoms() > MAX_INPUT_ATOMS:
        raise ValueError(f"구조 준비는 입력 원자 {MAX_INPUT_ATOMS}개까지 지원합니다.")
    if len(Chem.GetMolFrags(molecule)) != 1:
        raise ValueError("연결된 분자 한 개를 입력하세요.")
    if any(atom.GetAtomicNum() == 0 or atom.GetIsotope() for atom in molecule.GetAtoms()):
        raise ValueError("실제 원소 기호만 사용하세요. 동위원소 지정은 현재 계산 입력에 포함할 수 없습니다.")
    charge = Chem.GetFormalCharge(molecule)
    spin = sum(atom.GetNumRadicalElectrons() for atom in molecule.GetAtoms())
    if not -20 <= charge <= 20 or spin > 1:
        raise ValueError("전하 −20~20 및 닫힌껍질 또는 홀전자 한 개의 분자만 준비할 수 있습니다.")
    graph, editable = _graph_data(molecule)
    smiles = Chem.MolToSmiles(molecule, isomericSmiles=True)
    molecule = Chem.AddHs(molecule)
    symbols = [atom.GetSymbol() for atom in molecule.GetAtoms()]
    if len(symbols) > MAX_COORDINATE_ATOMS:
        raise ValueError(f"수소를 추가한 구조는 원자 {MAX_COORDINATE_ATOMS}개까지 지원합니다.")
    electrons = sum(atom.GetAtomicNum() for atom in molecule.GetAtoms()) - charge
    if electrons < 1 or electrons < spin or (electrons - spin) % 2:
        raise ValueError("계산 입력의 전자 수와 스핀을 확인하세요.")

    params = AllChem.ETKDGv3()
    params.randomSeed = body.seed
    params.numThreads = 1
    params.maxIterations = 60
    params.pruneRmsThresh = 0.25
    params.onlyHeavyAtomsForRMS = True
    try:
        embedded = list(AllChem.EmbedMultipleConfs(molecule, body.conformers, params))
    except (RuntimeError, ValueError) as exc:
        raise ValueError("RDKit에서 3D 구조를 생성하지 못했습니다.") from exc
    if not embedded:
        raise ValueError("RDKit에서 3D 구조를 생성하지 못했습니다.")

    try:
        if AllChem.MMFFHasAllMoleculeParams(molecule):
            force_field = "MMFF94s"
            optimized = AllChem.MMFFOptimizeMoleculeConfs(
                molecule, numThreads=1, maxIters=MAX_FORCE_FIELD_ITERATIONS, mmffVariant=force_field,
            )
        elif AllChem.UFFHasAllMoleculeParams(molecule):
            force_field = "UFF"
            optimized = AllChem.UFFOptimizeMoleculeConfs(
                molecule, numThreads=1, maxIters=MAX_FORCE_FIELD_ITERATIONS,
            )
        else:
            raise ValueError("이 분자에는 완전한 MMFF94s 또는 UFF 매개변수가 없습니다.")
    except RuntimeError as exc:
        raise ValueError("RDKit 힘장으로 구조를 최적화하지 못했습니다.") from exc

    ranked = []
    for conformer_id, (status, energy) in zip(embedded, optimized, strict=True):
        if status != 0 or not np.isfinite(energy):
            continue
        positions = molecule.GetConformer(conformer_id).GetPositions()
        if np.isfinite(positions).all():
            ranked.append((float(energy), conformer_id, positions.tolist()))
    if not ranked:
        raise ValueError("유효한 힘장 수렴 구조를 얻지 못했습니다.")
    ranked.sort(key=lambda item: (item[0], item[1]))
    lowest_energy = ranked[0][0]
    preview = {
        "name": name, "smiles": smiles, "charge": charge, "spin": spin,
        "rdkit_version": rdBase.rdkitVersion, "force_field": force_field, "seed": body.seed,
        "requested_conformers": body.conformers, "embedded_conformers": len(embedded),
        "graph_editable": editable, "graph": graph,
        "conformers": [
            {"atoms": [{"symbol": symbol, "position": position}
                       for symbol, position in zip(symbols, positions, strict=True)],
             "energy_kcal_mol": energy, "relative_energy_kcal_mol": energy - lowest_energy}
            for energy, _, positions in ranked
        ],
    }
    return _fingerprinted(preview)
