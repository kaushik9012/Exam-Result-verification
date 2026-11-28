// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title ExamResultRegistry
/// @notice Tamper-proof on-chain examination result management with role-based access,
///         versioned results, correction workflows, examiner role, revaluation state machine,
///         and a transparent audit trail.
/// @dev All marks data is stored on-chain. Events emit only hashes (never marks or reason text)
///      to preserve privacy on the public log.

contract ExamResultRegistry {

    // -----------------------------------------------------------------------
    //  Enums
    // -----------------------------------------------------------------------

    enum Role              { None, Admin, Faculty, Student, Examiner }
    enum Status            { Draft, Published }
    enum CorrectionStatus  { Pending, Approved, Rejected }
    enum RevaluationStatus { Submitted, Rejected, WithFaculty, FacultyReviewed, ReturnedToFaculty, Approved, Upheld, Withdrawn }

    // -----------------------------------------------------------------------
    //  Structs
    // -----------------------------------------------------------------------

    struct User {
        address wallet;
        string  id;
        string  name;
        Role    role;
        bool    active;
        uint64  registeredAt;
    }

    struct ResultVersion {
        string[] subjects;
        uint16[] marks;
        uint16[] maxMarks;
        bytes32  resultHash;
        uint32   version;
        address  enteredBy;
        uint64   timestamp;
        string   reason;
        uint8    passPercent;
    }

    struct Result {
        Status  status;
        uint32  currentVersion;
        bytes32 resultKey;
        string  rollNo;
        string  examId;
    }

    struct CorrectionRequest {
        uint256          id;
        bytes32          resultKey;
        address          requestedBy;
        string[]         newSubjects;
        uint16[]         newMarks;
        uint16[]         newMaxMarks;
        string           reason;
        CorrectionStatus status;
        uint64           createdAt;
        uint64           resolvedAt;
        string           adminNote;
        string           rollNo;
        string           examId;
    }

    struct RevaluationTransition {
        RevaluationStatus status;
        address           actor;
        uint64            timestamp;
    }

    struct RevaluationRequest {
        uint256           id;
        bytes32           resultKey;
        uint32            resultVersion;
        address           student;
        address           examiner;
        address           faculty;
        uint8[]           subjectIndexes;
        string            reason;
        RevaluationStatus status;
        uint16[]          proposedMarks;
        bytes32           proposedHash;
        string            examinerNote;
        string            facultyRemarks;
        uint8             returnCount;
        uint64            createdAt;
        uint64            updatedAt;
    }

    // -----------------------------------------------------------------------
    //  State
    // -----------------------------------------------------------------------

    address public admin;
    address public pendingAdmin;

    mapping(address => User)    public users;
    mapping(bytes32 => address) public idToWallet;

    mapping(bytes32 => string)  public classLabels;
    bytes32[]                   public classList;
    mapping(bytes32 => bool)    private _classExists;

    mapping(address => mapping(bytes32 => bool)) public facultyClasses;
    mapping(address => bytes32[])                private _facultyClassList;
    mapping(address => bytes32)                  public studentClass;

    mapping(address => mapping(bytes32 => bool)) public examinerClasses;
    mapping(address => bytes32[])                private _examinerClassList;

    mapping(bytes32 => Result)                           private _results;
    mapping(bytes32 => mapping(uint32 => ResultVersion)) private _versions;

    CorrectionRequest[] private _corrections;

    // Revaluation state
    uint256 public revaluationWindowDays = 7;
    uint8 public passPercent = 40;
    RevaluationRequest[] private _revaluations;
    mapping(uint256 => RevaluationTransition[]) private _revalHistory;
    mapping(bytes32 => bool)                    private _hasOpenReval;
    mapping(uint256 => string)                  private _revalExamId;

    mapping(address => uint256[]) private _studentRevals;
    mapping(address => uint256[]) private _examinerRevals;
    mapping(address => uint256[]) private _facultyRevals;
    uint256[]                     private _submittedRevals;

    // -----------------------------------------------------------------------
    //  Custom Errors
    // -----------------------------------------------------------------------

    error Unauthorized();
    error ZeroAddress();
    error DuplicateWallet(address wallet);
    error DuplicateId(string id);
    error UserNotFound();
    error UserInactive();
    error InvalidStringLength(string field, uint256 length);
    error EmptyString(string field);
    error InvalidClassFormat(string classCode);
    error ArrayLengthMismatch();
    error EmptyArray();
    error TooManySubjects();
    error MarksExceedMax(uint256 index, uint16 marks, uint16 maxMarks);
    error InvalidMaxMarks(uint256 index, uint16 maxMarks);
    error BatchTooLarge(uint256 size);
    error ClassNotAssigned(address user, string classCode);
    error ResultNotFound();
    error ResultNotPublished();
    error ResultAlreadyPublished();
    error CorrectionNotFound();
    error CorrectionAlreadyProcessed();
    error AdminCannotBeRegistered();
    error NoEtherAccepted();
    error ClassAlreadyAssigned();
    error AdminTransferNotProposed();
    error NotPendingAdmin();
    error DuplicateInBatch(string id);

    // Revaluation errors
    error NotAssignedExaminer();
    error RevaluationWindowClosed();
    error DuplicateOpenRevaluation();
    error InvalidStatusTransition();
    error NotAssignedFaculty();
    error ChangeNotRecommended();
    error ReturnLimitReached();
    error InvalidSubjectIndex();
    error InvalidReasonLength();
    error InvalidRemarksLength();
    error InvalidNoteLength();
    error RevaluationNotFound();
    error InvalidWindow();
    error InvalidPassPercent();

    // -----------------------------------------------------------------------
    //  Events
    // -----------------------------------------------------------------------

    event UserRegistered(address indexed wallet, string id, string name, Role role, uint64 timestamp);
    event UserStatusChanged(address indexed wallet, bool active, uint64 timestamp);
    event ClassAssigned(address indexed user, bytes32 indexed classHash, string classCode, uint64 timestamp);
    event ClassRemoved(address indexed user, bytes32 indexed classHash, string classCode, uint64 timestamp);
    event ResultDrafted(bytes32 indexed resultKey, string rollNo, string examId, uint32 version, bytes32 resultHash, address indexed by, uint64 timestamp);
    event ResultPublished(bytes32 indexed resultKey, string rollNo, string examId, uint32 version, bytes32 resultHash, address indexed by, uint64 timestamp);
    event CorrectionRequested(uint256 indexed requestId, bytes32 indexed resultKey, string rollNo, string examId, address indexed by, string reason, uint64 timestamp);
    event CorrectionApproved(uint256 indexed requestId, bytes32 indexed resultKey, uint32 newVersion, bytes32 newResultHash, uint64 timestamp);
    event CorrectionRejected(uint256 indexed requestId, bytes32 indexed resultKey, string adminNote, uint64 timestamp);
    event AdminTransferProposed(address indexed current, address indexed proposed, uint64 timestamp);
    event AdminTransferred(address indexed previous, address indexed newAdmin, uint64 timestamp);

    // Revaluation events - strictly hashes and IDs, no marks or reason text
    event RevaluationRequested(uint256 indexed id, bytes32 indexed resultKey, address indexed student, uint32 version);
    event RevaluationScreened(uint256 indexed id, address indexed examiner, bool accepted, address indexed faculty);
    event RevaluationReviewed(uint256 indexed id, address indexed faculty, bool changeRecommended, bytes32 proposedHash);
    event RevaluationReturned(uint256 indexed id, address indexed examiner);
    event RevaluationFinalized(uint256 indexed id, address indexed examiner, bool approved, uint32 newVersion, bytes32 newResultHash);
    event RevaluationWithdrawn(uint256 indexed id);
    event RevaluationWindowChanged(uint256 daysWindow);
    event PassPercentChanged(uint8 oldValue, uint8 newValue);

    // -----------------------------------------------------------------------
    //  Modifiers
    // -----------------------------------------------------------------------

    modifier onlyAdmin() {
        if (msg.sender != admin) revert Unauthorized();
        _;
    }

    modifier onlyActiveFaculty() {
        User storage u = users[msg.sender];
        if (u.role != Role.Faculty) revert Unauthorized();
        if (!u.active) revert UserInactive();
        _;
    }

    // -----------------------------------------------------------------------
    //  Constructor & Fallback
    // -----------------------------------------------------------------------

    constructor() {
        admin = msg.sender;
        users[msg.sender] = User({
            wallet: msg.sender,
            id: "ADMIN",
            name: "System Administrator",
            role: Role.Admin,
            active: true,
            registeredAt: uint64(block.timestamp)
        });
        idToWallet[keccak256(abi.encodePacked("ADMIN"))] = msg.sender;
        idToWallet[keccak256(abi.encodePacked("ADMIN001"))] = msg.sender;
        emit UserRegistered(msg.sender, "ADMIN", "System Administrator", Role.Admin, uint64(block.timestamp));
    }

    receive() external payable { revert NoEtherAccepted(); }
    fallback() external payable { revert NoEtherAccepted(); }

    // -----------------------------------------------------------------------
    //  Admin Transfer
    // -----------------------------------------------------------------------

    function proposeAdmin(address _newAdmin) external onlyAdmin {
        if (_newAdmin == address(0)) revert ZeroAddress();
        pendingAdmin = _newAdmin;
        emit AdminTransferProposed(msg.sender, _newAdmin, uint64(block.timestamp));
    }

    function acceptAdmin() external {
        if (pendingAdmin == address(0)) revert AdminTransferNotProposed();
        if (msg.sender != pendingAdmin) revert NotPendingAdmin();

        address oldAdmin = admin;
        users[oldAdmin].role = Role.None;
        users[oldAdmin].active = false;

        if (users[msg.sender].wallet != address(0)) {
            users[msg.sender].role = Role.Admin;
            users[msg.sender].active = true;
        } else {
            users[msg.sender] = User({
                wallet: msg.sender,
                id: "ADMIN",
                name: "System Administrator",
                role: Role.Admin,
                active: true,
                registeredAt: uint64(block.timestamp)
            });
            idToWallet[keccak256(abi.encodePacked("ADMIN"))] = msg.sender;
            idToWallet[keccak256(abi.encodePacked("ADMIN001"))] = msg.sender;
        }

        admin = msg.sender;
        pendingAdmin = address(0);
        emit AdminTransferred(oldAdmin, msg.sender, uint64(block.timestamp));
    }

    // -----------------------------------------------------------------------
    //  Registration
    // -----------------------------------------------------------------------

    function registerFaculty(
        address _wallet,
        string calldata _id,
        string calldata _name,
        string[] calldata _classes
    ) external onlyAdmin {
        _validateRegistration(_wallet, _id, _name);
        _createUser(_wallet, _id, _name, Role.Faculty);
        for (uint256 i = 0; i < _classes.length; i++) {
            _assignClass(_wallet, _classes[i]);
        }
    }

    function registerStudent(
        address _wallet,
        string calldata _rollNo,
        string calldata _name,
        string calldata _classCode
    ) external onlyAdmin {
        _validateRegistration(_wallet, _rollNo, _name);
        bytes32 ch = _validateAndRegisterClass(_classCode);
        _createUser(_wallet, _rollNo, _name, Role.Student);
        studentClass[_wallet] = ch;
    }

    function registerFacultyBatch(
        address[] calldata _wallets,
        string[] calldata _ids,
        string[] calldata _names,
        string[][] calldata _classes
    ) external onlyAdmin {
        uint256 len = _wallets.length;
        if (len == 0) revert EmptyArray();
        if (len > 25) revert BatchTooLarge(len);
        if (len != _ids.length || len != _names.length || len != _classes.length)
            revert ArrayLengthMismatch();

        for (uint256 i = 0; i < len; i++) {
            for (uint256 j = i + 1; j < len; j++) {
                if (_wallets[i] == _wallets[j]) revert DuplicateWallet(_wallets[i]);
                if (_strEq(_ids[i], _ids[j])) revert DuplicateInBatch(_ids[j]);
            }
        }

        for (uint256 i = 0; i < len; i++) {
            _validateRegistration(_wallets[i], _ids[i], _names[i]);
            _createUser(_wallets[i], _ids[i], _names[i], Role.Faculty);
            for (uint256 c = 0; c < _classes[i].length; c++) {
                _assignClass(_wallets[i], _classes[i][c]);
            }
        }
    }

    function registerStudentBatch(
        address[] calldata _wallets,
        string[] calldata _rollNos,
        string[] calldata _names,
        string[] calldata _classCodes
    ) external onlyAdmin {
        uint256 len = _wallets.length;
        if (len == 0) revert EmptyArray();
        if (len > 25) revert BatchTooLarge(len);
        if (len != _rollNos.length || len != _names.length || len != _classCodes.length)
            revert ArrayLengthMismatch();

        for (uint256 i = 0; i < len; i++) {
            for (uint256 j = i + 1; j < len; j++) {
                if (_wallets[i] == _wallets[j]) revert DuplicateWallet(_wallets[i]);
                if (_strEq(_rollNos[i], _rollNos[j])) revert DuplicateInBatch(_rollNos[j]);
            }
        }

        for (uint256 i = 0; i < len; i++) {
            _validateRegistration(_wallets[i], _rollNos[i], _names[i]);
            bytes32 ch = _validateAndRegisterClass(_classCodes[i]);
            _createUser(_wallets[i], _rollNos[i], _names[i], Role.Student);
            studentClass[_wallets[i]] = ch;
        }
    }

    function registerExaminer(
        address _wallet,
        string calldata _id,
        string calldata _name,
        string[] calldata _classes
    ) external onlyAdmin {
        _validateRegistration(_wallet, _id, _name);
        _createUser(_wallet, _id, _name, Role.Examiner);
        for (uint256 i = 0; i < _classes.length; i++) {
            _assignClassToExaminer(_wallet, _classes[i]);
        }
    }

    function registerExaminerBatch(
        address[] calldata _wallets,
        string[] calldata _ids,
        string[] calldata _names,
        string[][] calldata _classes
    ) external onlyAdmin {
        uint256 len = _wallets.length;
        if (len == 0) revert EmptyArray();
        if (len > 25) revert BatchTooLarge(len);
        if (len != _ids.length || len != _names.length || len != _classes.length)
            revert ArrayLengthMismatch();

        for (uint256 i = 0; i < len; i++) {
            for (uint256 j = i + 1; j < len; j++) {
                if (_wallets[i] == _wallets[j]) revert DuplicateWallet(_wallets[i]);
                if (_strEq(_ids[i], _ids[j])) revert DuplicateInBatch(_ids[j]);
            }
        }

        for (uint256 i = 0; i < len; i++) {
            _validateRegistration(_wallets[i], _ids[i], _names[i]);
            _createUser(_wallets[i], _ids[i], _names[i], Role.Examiner);
            for (uint256 c = 0; c < _classes[i].length; c++) {
                _assignClassToExaminer(_wallets[i], _classes[i][c]);
            }
        }
    }

    function assignClassToFaculty(address _faculty, string calldata _classCode) external onlyAdmin {
        if (users[_faculty].role != Role.Faculty) revert Unauthorized();
        if (!users[_faculty].active) revert UserInactive();
        _assignClass(_faculty, _classCode);
    }

    function removeClassFromFaculty(address _faculty, string calldata _classCode) external onlyAdmin {
        if (users[_faculty].role != Role.Faculty) revert Unauthorized();
        bytes32 ch = keccak256(abi.encodePacked(_classCode));
        if (!facultyClasses[_faculty][ch]) revert ClassNotAssigned(_faculty, _classCode);

        facultyClasses[_faculty][ch] = false;
        bytes32[] storage fList = _facultyClassList[_faculty];
        for (uint256 i = 0; i < fList.length; i++) {
            if (fList[i] == ch) {
                fList[i] = fList[fList.length - 1];
                fList.pop();
                break;
            }
        }
        emit ClassRemoved(_faculty, ch, _classCode, uint64(block.timestamp));
    }

    function assignClassToExaminer(address _examiner, string calldata _classCode) external onlyAdmin {
        if (users[_examiner].role != Role.Examiner) revert Unauthorized();
        if (!users[_examiner].active) revert UserInactive();
        _assignClassToExaminer(_examiner, _classCode);
    }

    function removeClassFromExaminer(address _examiner, string calldata _classCode) external onlyAdmin {
        if (users[_examiner].role != Role.Examiner) revert Unauthorized();
        bytes32 ch = keccak256(abi.encodePacked(_classCode));
        if (!examinerClasses[_examiner][ch]) revert ClassNotAssigned(_examiner, _classCode);

        examinerClasses[_examiner][ch] = false;
        bytes32[] storage eList = _examinerClassList[_examiner];
        for (uint256 i = 0; i < eList.length; i++) {
            if (eList[i] == ch) {
                eList[i] = eList[eList.length - 1];
                eList.pop();
                break;
            }
        }
        emit ClassRemoved(_examiner, ch, _classCode, uint64(block.timestamp));
    }

    function setUserActive(address _wallet, bool _active) external onlyAdmin {
        if (_wallet == address(0)) revert ZeroAddress();
        if (users[_wallet].wallet == address(0)) revert UserNotFound();
        if (users[_wallet].role == Role.Admin) revert Unauthorized();
        users[_wallet].active = _active;
        emit UserStatusChanged(_wallet, _active, uint64(block.timestamp));
    }

    // -----------------------------------------------------------------------
    //  Faculty -- Results
    // -----------------------------------------------------------------------

    function uploadResult(
        string calldata _rollNo,
        string calldata _examId,
        string[] calldata _subjects,
        uint16[] calldata _marks,
        uint16[] calldata _maxMarks
    ) external onlyActiveFaculty {
        _validateResultArrays(_subjects, _marks, _maxMarks);
        _requireStudentInFacultyClass(_rollNo);

        bytes32 rKey = _resultKey(_rollNo, _examId);
        Result storage r = _results[rKey];

        if (r.resultKey != bytes32(0) && r.status == Status.Published)
            revert ResultAlreadyPublished();

        bytes32 rHash = _computeResultHash(_rollNo, _examId, _subjects, _marks, _maxMarks, passPercent);
        uint32 ver = 1;

        r.resultKey = rKey;
        r.status = Status.Draft;
        r.currentVersion = ver;
        r.rollNo = _rollNo;
        r.examId = _examId;

        _setVersion(rKey, ver, _subjects, _marks, _maxMarks, rHash, msg.sender, "", passPercent);
        emit ResultDrafted(rKey, _rollNo, _examId, ver, rHash, msg.sender, uint64(block.timestamp));
    }

    function publishResult(string calldata _rollNo, string calldata _examId) external onlyActiveFaculty {
        _requireStudentInFacultyClass(_rollNo);
        bytes32 rKey = _resultKey(_rollNo, _examId);
        Result storage r = _results[rKey];
        if (r.resultKey == bytes32(0)) revert ResultNotFound();
        if (r.status == Status.Published) revert ResultAlreadyPublished();

        r.status = Status.Published;
        ResultVersion storage rv = _versions[rKey][r.currentVersion];
        rv.passPercent = passPercent;
        rv.resultHash = _computeResultHash(_rollNo, _examId, rv.subjects, rv.marks, rv.maxMarks, passPercent);
        emit ResultPublished(rKey, _rollNo, _examId, r.currentVersion, rv.resultHash, msg.sender, uint64(block.timestamp));
    }

    function requestCorrection(
        string calldata _rollNo,
        string calldata _examId,
        string[] calldata _subjects,
        uint16[] calldata _marks,
        uint16[] calldata _maxMarks,
        string calldata _reason
    ) external onlyActiveFaculty {
        _validateResultArrays(_subjects, _marks, _maxMarks);
        if (bytes(_reason).length == 0) revert EmptyString("reason");
        _validateStringLen(_reason, "reason", 200);
        _requireStudentInFacultyClass(_rollNo);

        bytes32 rKey = _resultKey(_rollNo, _examId);
        Result storage r = _results[rKey];
        if (r.resultKey == bytes32(0)) revert ResultNotFound();
        if (r.status != Status.Published) revert ResultNotPublished();

        uint256 reqId = _corrections.length;
        _corrections.push();
        CorrectionRequest storage cr = _corrections[reqId];
        cr.id = reqId;
        cr.resultKey = rKey;
        cr.requestedBy = msg.sender;
        cr.newSubjects = _subjects;
        cr.newMarks = _marks;
        cr.newMaxMarks = _maxMarks;
        cr.reason = _reason;
        cr.status = CorrectionStatus.Pending;
        cr.createdAt = uint64(block.timestamp);
        cr.rollNo = _rollNo;
        cr.examId = _examId;

        emit CorrectionRequested(reqId, rKey, _rollNo, _examId, msg.sender, _reason, uint64(block.timestamp));
    }

    // -----------------------------------------------------------------------
    //  Admin -- Corrections & Settings
    // -----------------------------------------------------------------------

    function approveCorrection(uint256 _requestId) external onlyAdmin {
        if (_requestId >= _corrections.length) revert CorrectionNotFound();
        CorrectionRequest storage cr = _corrections[_requestId];
        if (cr.status != CorrectionStatus.Pending) revert CorrectionAlreadyProcessed();

        cr.status = CorrectionStatus.Approved;
        cr.resolvedAt = uint64(block.timestamp);

        Result storage r = _results[cr.resultKey];
        uint32 oldVer = r.currentVersion;
        uint32 newVer = oldVer + 1;
        r.currentVersion = newVer;

        uint8 origPassPercent = _versions[cr.resultKey][oldVer].passPercent;

        bytes32 newHash = _computeResultHash(cr.rollNo, cr.examId, cr.newSubjects, cr.newMarks, cr.newMaxMarks, origPassPercent);
        _setVersion(cr.resultKey, newVer, cr.newSubjects, cr.newMarks, cr.newMaxMarks, newHash, cr.requestedBy, cr.reason, origPassPercent);

        emit CorrectionApproved(_requestId, cr.resultKey, newVer, newHash, uint64(block.timestamp));
    }

    function rejectCorrection(uint256 _requestId, string calldata _note) external onlyAdmin {
        if (_requestId >= _corrections.length) revert CorrectionNotFound();
        CorrectionRequest storage cr = _corrections[_requestId];
        if (cr.status != CorrectionStatus.Pending) revert CorrectionAlreadyProcessed();

        cr.status = CorrectionStatus.Rejected;
        cr.resolvedAt = uint64(block.timestamp);
        cr.adminNote = _note;
        emit CorrectionRejected(_requestId, cr.resultKey, _note, uint64(block.timestamp));
    }

    function setRevaluationWindow(uint256 _days) external onlyAdmin {
        if (_days < 1 || _days > 30) revert InvalidWindow();
        revaluationWindowDays = _days;
        emit RevaluationWindowChanged(_days);
    }

    function setPassPercent(uint8 _passPercent) external onlyAdmin {
        if (_passPercent < 1 || _passPercent > 100) revert InvalidPassPercent();
        uint8 oldVal = passPercent;
        passPercent = _passPercent;
        emit PassPercentChanged(oldVal, _passPercent);
    }

    // -----------------------------------------------------------------------
    //  Revaluation State Machine
    // -----------------------------------------------------------------------

    /// @notice Student initiates a revaluation request on a published result within the valid window.
    function requestRevaluation(
        string calldata _examId,
        uint8[] calldata _subjectIndexes,
        string calldata _reason
    ) external {
        User storage u = users[msg.sender];
        if (u.role != Role.Student) revert Unauthorized();
        if (!u.active) revert UserInactive();

        if (bytes(_reason).length < 10 || bytes(_reason).length > 200) revert InvalidReasonLength();

        bytes32 rKey = _resultKey(u.id, _examId);
        Result storage r = _results[rKey];
        if (r.resultKey == bytes32(0)) revert ResultNotFound();
        if (r.status != Status.Published) revert ResultNotPublished();

        uint32 curVer = r.currentVersion;
        ResultVersion storage curRv = _versions[rKey][curVer];

        if (block.timestamp > curRv.timestamp + (revaluationWindowDays * 1 days)) {
            revert RevaluationWindowClosed();
        }

        uint256 subLen = _subjectIndexes.length;
        if (subLen == 0 || subLen > curRv.subjects.length) revert InvalidSubjectIndex();

        for (uint256 i = 0; i < subLen; i++) {
            if (_subjectIndexes[i] >= curRv.subjects.length) revert InvalidSubjectIndex();
            for (uint256 j = i + 1; j < subLen; j++) {
                if (_subjectIndexes[i] == _subjectIndexes[j]) revert InvalidSubjectIndex();
            }
        }

        bytes32 openKey = keccak256(abi.encode(msg.sender, _examId, curVer));
        if (_hasOpenReval[openKey]) revert DuplicateOpenRevaluation();
        _hasOpenReval[openKey] = true;

        uint256 reqId = _revaluations.length;
        _revaluations.push();
        RevaluationRequest storage req = _revaluations[reqId];

        req.id = reqId;
        req.resultKey = rKey;
        req.resultVersion = curVer;
        req.student = msg.sender;
        req.examiner = address(0);
        req.faculty = address(0);
        req.subjectIndexes = _subjectIndexes;
        req.reason = _reason;
        req.status = RevaluationStatus.Submitted;
        req.proposedHash = bytes32(0);
        req.examinerNote = "";
        req.facultyRemarks = "";
        req.returnCount = 0;
        req.createdAt = uint64(block.timestamp);
        req.updatedAt = uint64(block.timestamp);

        _revalExamId[reqId] = _examId;
        _revalHistory[reqId].push(RevaluationTransition({
            status: RevaluationStatus.Submitted,
            actor: msg.sender,
            timestamp: uint64(block.timestamp)
        }));

        _studentRevals[msg.sender].push(reqId);
        _submittedRevals.push(reqId);

        emit RevaluationRequested(reqId, rKey, msg.sender, curVer);
    }

    /// @notice Student withdraws a revaluation request while in Submitted status.
    function withdrawRevaluation(uint256 _id) external {
        if (_id >= _revaluations.length) revert RevaluationNotFound();
        RevaluationRequest storage req = _revaluations[_id];

        if (msg.sender != req.student) revert Unauthorized();
        if (req.status != RevaluationStatus.Submitted) revert InvalidStatusTransition();

        req.status = RevaluationStatus.Withdrawn;
        req.updatedAt = uint64(block.timestamp);

        bytes32 openKey = keccak256(abi.encode(req.student, _revalExamId[_id], req.resultVersion));
        _hasOpenReval[openKey] = false;

        _revalHistory[_id].push(RevaluationTransition({
            status: RevaluationStatus.Withdrawn,
            actor: msg.sender,
            timestamp: uint64(block.timestamp)
        }));

        emit RevaluationWithdrawn(_id);
    }

    /// @notice Examiner screens a submitted request, accepting and forwarding to faculty or rejecting with a note.
    function screenRevaluation(
        uint256 _id,
        bool _accept,
        address _faculty,
        string calldata _note
    ) external {
        if (_id >= _revaluations.length) revert RevaluationNotFound();
        RevaluationRequest storage req = _revaluations[_id];

        User storage u = users[msg.sender];
        if (u.role != Role.Examiner) revert Unauthorized();
        if (!u.active) revert UserInactive();

        if (req.status != RevaluationStatus.Submitted) revert InvalidStatusTransition();

        bytes32 sClass = studentClass[req.student];
        if (!examinerClasses[msg.sender][sClass]) revert NotAssignedExaminer();

        if (!_accept) {
            if (bytes(_note).length < 10 || bytes(_note).length > 200) revert InvalidNoteLength();
            req.status = RevaluationStatus.Rejected;
            req.examiner = msg.sender;
            req.examinerNote = _note;
            req.updatedAt = uint64(block.timestamp);

            bytes32 openKey = keccak256(abi.encode(req.student, _revalExamId[_id], req.resultVersion));
            _hasOpenReval[openKey] = false;

            _revalHistory[_id].push(RevaluationTransition({
                status: RevaluationStatus.Rejected,
                actor: msg.sender,
                timestamp: uint64(block.timestamp)
            }));
            _examinerRevals[msg.sender].push(_id);

            emit RevaluationScreened(_id, msg.sender, false, address(0));
        } else {
            User storage f = users[_faculty];
            if (f.role != Role.Faculty) revert NotAssignedFaculty();
            if (!f.active) revert UserInactive();
            if (!facultyClasses[_faculty][sClass]) revert NotAssignedFaculty();

            if (bytes(_note).length > 0) {
                if (bytes(_note).length < 10 || bytes(_note).length > 200) revert InvalidNoteLength();
                req.examinerNote = _note;
            }

            req.status = RevaluationStatus.WithFaculty;
            req.examiner = msg.sender;
            req.faculty = _faculty;
            req.updatedAt = uint64(block.timestamp);

            _revalHistory[_id].push(RevaluationTransition({
                status: RevaluationStatus.WithFaculty,
                actor: msg.sender,
                timestamp: uint64(block.timestamp)
            }));
            _examinerRevals[msg.sender].push(_id);
            _facultyRevals[_faculty].push(_id);

            emit RevaluationScreened(_id, msg.sender, true, _faculty);
        }
    }

    /// @notice Assigned faculty submits academic review and proposed marks if changes are recommended.
    function submitFacultyReview(
        uint256 _id,
        bool _changeRecommended,
        uint16[] calldata _proposedMarks,
        string calldata _remarks
    ) external {
        if (_id >= _revaluations.length) revert RevaluationNotFound();
        RevaluationRequest storage req = _revaluations[_id];

        if (msg.sender != req.faculty) revert NotAssignedFaculty();
        if (!users[msg.sender].active) revert UserInactive();

        if (req.status != RevaluationStatus.WithFaculty && req.status != RevaluationStatus.ReturnedToFaculty) {
            revert InvalidStatusTransition();
        }

        if (bytes(_remarks).length < 10 || bytes(_remarks).length > 200) revert InvalidRemarksLength();

        Result storage r = _results[req.resultKey];
        ResultVersion storage curRv = _versions[req.resultKey][req.resultVersion];

        if (_changeRecommended) {
            if (_proposedMarks.length != req.subjectIndexes.length) revert ArrayLengthMismatch();

            bool hasDiff = false;
            uint256 totalSubs = curRv.subjects.length;
            uint16[] memory fullMarks = new uint16[](totalSubs);
            for (uint256 i = 0; i < totalSubs; i++) {
                fullMarks[i] = curRv.marks[i];
            }

            for (uint256 i = 0; i < req.subjectIndexes.length; i++) {
                uint8 subIdx = req.subjectIndexes[i];
                uint16 pMark = _proposedMarks[i];
                if (pMark > curRv.maxMarks[subIdx]) {
                    revert MarksExceedMax(subIdx, pMark, curRv.maxMarks[subIdx]);
                }
                if (pMark != curRv.marks[subIdx]) {
                    hasDiff = true;
                }
                fullMarks[subIdx] = pMark;
            }

            if (!hasDiff) revert ChangeNotRecommended();

            string memory rollNo = users[req.student].id;
            bytes32 pHash = _computeResultHash(rollNo, r.examId, curRv.subjects, fullMarks, curRv.maxMarks, curRv.passPercent);

            req.proposedMarks = _proposedMarks;
            req.proposedHash = pHash;
        } else {
            if (_proposedMarks.length != 0) revert ArrayLengthMismatch();
            delete req.proposedMarks;
            req.proposedHash = bytes32(0);
        }

        req.facultyRemarks = _remarks;
        req.status = RevaluationStatus.FacultyReviewed;
        req.updatedAt = uint64(block.timestamp);

        _revalHistory[_id].push(RevaluationTransition({
            status: RevaluationStatus.FacultyReviewed,
            actor: msg.sender,
            timestamp: uint64(block.timestamp)
        }));

        emit RevaluationReviewed(_id, msg.sender, _changeRecommended, req.proposedHash);
    }

    /// @notice Examiner returns a faculty review for reconsideration (at most once).
    function returnToFaculty(uint256 _id, string calldata _note) external {
        if (_id >= _revaluations.length) revert RevaluationNotFound();
        RevaluationRequest storage req = _revaluations[_id];

        if (msg.sender != req.examiner) revert NotAssignedExaminer();
        if (!users[msg.sender].active) revert UserInactive();

        if (req.status != RevaluationStatus.FacultyReviewed) revert InvalidStatusTransition();
        if (req.returnCount >= 1) revert ReturnLimitReached();
        if (bytes(_note).length < 10 || bytes(_note).length > 200) revert InvalidNoteLength();

        req.returnCount += 1;
        req.examinerNote = _note;
        req.status = RevaluationStatus.ReturnedToFaculty;
        req.updatedAt = uint64(block.timestamp);

        _revalHistory[_id].push(RevaluationTransition({
            status: RevaluationStatus.ReturnedToFaculty,
            actor: msg.sender,
            timestamp: uint64(block.timestamp)
        }));

        emit RevaluationReturned(_id, msg.sender);
    }

    /// @notice Examiner finalizes the revaluation, either approving the proposed marks or upholding original marks.
    function finalizeRevaluation(uint256 _id, bool _approve, string calldata _note) external {
        if (_id >= _revaluations.length) revert RevaluationNotFound();
        RevaluationRequest storage req = _revaluations[_id];

        if (msg.sender != req.examiner) revert NotAssignedExaminer();
        if (!users[msg.sender].active) revert UserInactive();

        if (req.status != RevaluationStatus.FacultyReviewed) revert InvalidStatusTransition();
        if (bytes(_note).length < 10 || bytes(_note).length > 200) revert InvalidNoteLength();

        bytes32 openKey = keccak256(abi.encode(req.student, _revalExamId[_id], req.resultVersion));
        _hasOpenReval[openKey] = false;

        Result storage r = _results[req.resultKey];

        if (_approve) {
            if (req.proposedHash == bytes32(0)) revert ChangeNotRecommended();

            ResultVersion storage curRv = _versions[req.resultKey][r.currentVersion];
            uint256 totalSubs = curRv.subjects.length;
            uint16[] memory fullMarks = new uint16[](totalSubs);
            for (uint256 i = 0; i < totalSubs; i++) {
                fullMarks[i] = curRv.marks[i];
            }
            for (uint256 i = 0; i < req.subjectIndexes.length; i++) {
                fullMarks[req.subjectIndexes[i]] = req.proposedMarks[i];
            }

            uint32 newVer = r.currentVersion + 1;
            r.currentVersion = newVer;
            string memory reason = string(abi.encodePacked("Revaluation #", _uintToString(_id)));

            _setVersion(req.resultKey, newVer, curRv.subjects, fullMarks, curRv.maxMarks, req.proposedHash, msg.sender, reason, curRv.passPercent);

            req.status = RevaluationStatus.Approved;
            req.examinerNote = _note;
            req.updatedAt = uint64(block.timestamp);

            _revalHistory[_id].push(RevaluationTransition({
                status: RevaluationStatus.Approved,
                actor: msg.sender,
                timestamp: uint64(block.timestamp)
            }));

            emit RevaluationFinalized(_id, msg.sender, true, newVer, req.proposedHash);
        } else {
            req.status = RevaluationStatus.Upheld;
            req.examinerNote = _note;
            req.updatedAt = uint64(block.timestamp);

            _revalHistory[_id].push(RevaluationTransition({
                status: RevaluationStatus.Upheld,
                actor: msg.sender,
                timestamp: uint64(block.timestamp)
            }));

            emit RevaluationFinalized(_id, msg.sender, false, r.currentVersion, bytes32(0));
        }
    }

    // -----------------------------------------------------------------------
    //  View Functions
    // -----------------------------------------------------------------------

    function getUser(address _wallet) external view returns (User memory) {
        return users[_wallet];
    }

    function getWalletById(string calldata _id) external view returns (address) {
        return idToWallet[keccak256(abi.encodePacked(_id))];
    }

    function getFacultyClasses(address _faculty) external view returns (bytes32[] memory hashes, string[] memory labels) {
        bytes32[] storage fList = _facultyClassList[_faculty];
        uint256 len = fList.length;
        hashes = new bytes32[](len);
        labels = new string[](len);
        for (uint256 i = 0; i < len; i++) {
            hashes[i] = fList[i];
            labels[i] = classLabels[fList[i]];
        }
    }

    function getExaminerClasses(address _examiner) external view returns (bytes32[] memory hashes, string[] memory labels) {
        bytes32[] storage eList = _examinerClassList[_examiner];
        uint256 len = eList.length;
        hashes = new bytes32[](len);
        labels = new string[](len);
        for (uint256 i = 0; i < len; i++) {
            hashes[i] = eList[i];
            labels[i] = classLabels[eList[i]];
        }
    }

    function getResult(
        string calldata _rollNo,
        string calldata _examId
    ) external view returns (ResultVersion memory rv, Status status) {
        bytes32 rKey = _resultKey(_rollNo, _examId);
        Result storage r = _results[rKey];
        if (r.resultKey == bytes32(0)) revert ResultNotFound();

        address studentWallet = idToWallet[keccak256(abi.encodePacked(_rollNo))];

        if (msg.sender == studentWallet) {
            if (r.status != Status.Published) revert ResultNotPublished();
        } else if (users[msg.sender].role == Role.Faculty) {
            bytes32 sClass = studentClass[studentWallet];
            if (!facultyClasses[msg.sender][sClass]) revert Unauthorized();
        } else if (users[msg.sender].role == Role.Examiner) {
            bytes32 sClass = studentClass[studentWallet];
            if (!examinerClasses[msg.sender][sClass]) revert Unauthorized();
        } else if (users[msg.sender].role != Role.Admin) {
            revert Unauthorized();
        }

        rv = _versions[rKey][r.currentVersion];
        status = r.status;
    }

    function getVersion(
        string calldata _rollNo,
        string calldata _examId,
        uint32 _version
    ) external view returns (ResultVersion memory) {
        bytes32 rKey = _resultKey(_rollNo, _examId);
        Result storage r = _results[rKey];
        if (r.resultKey == bytes32(0)) revert ResultNotFound();
        if (_version == 0 || _version > r.currentVersion) revert ResultNotFound();

        address studentWallet = idToWallet[keccak256(abi.encodePacked(_rollNo))];
        if (msg.sender == studentWallet) {
            if (r.status != Status.Published) revert ResultNotPublished();
        } else if (users[msg.sender].role == Role.Faculty) {
            bytes32 sClass = studentClass[studentWallet];
            if (!facultyClasses[msg.sender][sClass]) revert Unauthorized();
        } else if (users[msg.sender].role == Role.Examiner) {
            bytes32 sClass = studentClass[studentWallet];
            if (!examinerClasses[msg.sender][sClass]) revert Unauthorized();
        } else if (users[msg.sender].role != Role.Admin) {
            revert Unauthorized();
        }

        return _versions[rKey][_version];
    }

    function isSubjectPassed(uint16 marks, uint16 maxMarks, uint8 _passPercent) public pure returns (bool) {
        if (marks == 0) return false;
        return (uint32(marks) * 100 >= uint32(maxMarks) * uint32(_passPercent));
    }

    function getOutcome(
        string calldata _rollNo,
        string calldata _examId,
        uint32 _version
    ) external view returns (bool passed, uint8 failedCount, uint8[] memory failedSubjectIndexes) {
        bytes32 rKey = _resultKey(_rollNo, _examId);
        Result storage r = _results[rKey];
        if (r.resultKey == bytes32(0)) revert ResultNotFound();
        if (_version == 0 || _version > r.currentVersion) revert ResultNotFound();

        address studentWallet = idToWallet[keccak256(abi.encodePacked(_rollNo))];
        if (msg.sender == studentWallet) {
            if (r.status != Status.Published) revert ResultNotPublished();
        } else if (users[msg.sender].role == Role.Faculty) {
            bytes32 sClass = studentClass[studentWallet];
            if (!facultyClasses[msg.sender][sClass]) revert Unauthorized();
        } else if (users[msg.sender].role == Role.Examiner) {
            bytes32 sClass = studentClass[studentWallet];
            if (!examinerClasses[msg.sender][sClass]) revert Unauthorized();
        } else if (users[msg.sender].role != Role.Admin) {
            revert Unauthorized();
        }

        ResultVersion storage rv = _versions[rKey][_version];
        uint256 total = rv.subjects.length;
        uint8 failCount = 0;
        for (uint256 i = 0; i < total; i++) {
            if (!isSubjectPassed(rv.marks[i], rv.maxMarks[i], rv.passPercent)) {
                failCount++;
            }
        }

        failedCount = failCount;
        passed = (failCount == 0);
        failedSubjectIndexes = new uint8[](failCount);
        uint8 idx = 0;
        for (uint256 i = 0; i < total; i++) {
            if (!isSubjectPassed(rv.marks[i], rv.maxMarks[i], rv.passPercent)) {
                failedSubjectIndexes[idx] = uint8(i);
                idx++;
            }
        }
    }

    function getVersionCount(string calldata _rollNo, string calldata _examId) external view returns (uint32) {
        bytes32 rKey = _resultKey(_rollNo, _examId);
        return _results[rKey].currentVersion;
    }

    function getCorrectionRequest(uint256 _requestId) external view returns (CorrectionRequest memory) {
        if (_requestId >= _corrections.length) revert CorrectionNotFound();
        return _corrections[_requestId];
    }

    function correctionRequestCount() external view returns (uint256) {
        return _corrections.length;
    }

    function verifyResult(
        string calldata _rollNo,
        string calldata _examId,
        bytes32 _hash
    ) external view returns (bool valid, Status status, uint32 currentVersion, uint64 timestamp) {
        bytes32 rKey = _resultKey(_rollNo, _examId);
        Result storage r = _results[rKey];
        if (r.resultKey == bytes32(0)) return (false, Status.Draft, 0, 0);

        ResultVersion storage cv = _versions[rKey][r.currentVersion];
        valid = (cv.resultHash == _hash);
        status = r.status;
        currentVersion = r.currentVersion;
        timestamp = cv.timestamp;
    }

    function getResultStatus(
        string calldata _rollNo,
        string calldata _examId
    ) external view returns (bool exists, Status status, uint32 currentVersion) {
        bytes32 rKey = _resultKey(_rollNo, _examId);
        Result storage r = _results[rKey];
        if (r.resultKey == bytes32(0)) return (false, Status.Draft, 0);
        return (true, r.status, r.currentVersion);
    }

    function getClassCount() external view returns (uint256) {
        return classList.length;
    }

    function getClassByIndex(uint256 _index) external view returns (bytes32 classHash, string memory label) {
        return (classList[_index], classLabels[classList[_index]]);
    }

    function getStudentClass(address _student) external view returns (bytes32 classHash, string memory label) {
        bytes32 ch = studentClass[_student];
        return (ch, classLabels[ch]);
    }

    // -----------------------------------------------------------------------
    //  Revaluation Views
    // -----------------------------------------------------------------------

    function getRevaluation(uint256 _id) external view returns (RevaluationRequest memory) {
        if (_id >= _revaluations.length) revert RevaluationNotFound();
        RevaluationRequest storage req = _revaluations[_id];
        bool isClassExaminer = (users[msg.sender].role == Role.Examiner &&
            users[msg.sender].active &&
            examinerClasses[msg.sender][studentClass[req.student]]);
        if (
            msg.sender != req.student &&
            msg.sender != req.examiner &&
            msg.sender != req.faculty &&
            !isClassExaminer &&
            users[msg.sender].role != Role.Admin
        ) {
            revert Unauthorized();
        }
        return req;
    }

    function getRevaluationHistory(uint256 _id) external view returns (RevaluationTransition[] memory) {
        if (_id >= _revaluations.length) revert RevaluationNotFound();
        RevaluationRequest storage req = _revaluations[_id];
        bool isClassExaminer = (users[msg.sender].role == Role.Examiner &&
            users[msg.sender].active &&
            examinerClasses[msg.sender][studentClass[req.student]]);
        if (
            msg.sender != req.student &&
            msg.sender != req.examiner &&
            msg.sender != req.faculty &&
            !isClassExaminer &&
            users[msg.sender].role != Role.Admin
        ) {
            revert Unauthorized();
        }
        return _revalHistory[_id];
    }

    function revaluationCount() external view returns (uint256) {
        return _revaluations.length;
    }

    function getStudentRevaluations(address _student) external view returns (uint256[] memory) {
        if (msg.sender != _student && users[msg.sender].role != Role.Admin) {
            revert Unauthorized();
        }
        return _studentRevals[_student];
    }

    /// @notice Architectural decision: Examiner and faculty access underlying marks exclusively
    ///         through the request they are assigned to, preserving student privacy outside review scope.
    function getRevaluationMarks(uint256 _id) external view returns (
        string[] memory subjects,
        uint16[] memory currentMarks,
        uint16[] memory maxMarks,
        uint16[] memory proposedMarks
    ) {
        if (_id >= _revaluations.length) revert RevaluationNotFound();
        RevaluationRequest storage req = _revaluations[_id];
        bool isClassExaminer = (users[msg.sender].role == Role.Examiner &&
            users[msg.sender].active &&
            examinerClasses[msg.sender][studentClass[req.student]]);
        if (
            msg.sender != req.student &&
            msg.sender != req.examiner &&
            msg.sender != req.faculty &&
            !isClassExaminer &&
            users[msg.sender].role != Role.Admin
        ) {
            revert Unauthorized();
        }
        ResultVersion storage curRv = _versions[req.resultKey][req.resultVersion];
        subjects = curRv.subjects;
        currentMarks = curRv.marks;
        maxMarks = curRv.maxMarks;
        proposedMarks = req.proposedMarks;
    }

    function getExaminerQueue(
        address _examiner,
        RevaluationStatus _status,
        uint256 _offset,
        uint256 _limit
    ) public view returns (uint256[] memory ids, uint256 total) {
        if (_limit == 0 || _limit > 25) revert BatchTooLarge(_limit);

        if (_status == RevaluationStatus.Submitted) {
            uint256 matchCount = 0;
            for (uint256 i = 0; i < _submittedRevals.length; i++) {
                uint256 rId = _submittedRevals[i];
                RevaluationRequest storage req = _revaluations[rId];
                if (req.status == RevaluationStatus.Submitted) {
                    bytes32 sClass = studentClass[req.student];
                    if (examinerClasses[_examiner][sClass]) {
                        matchCount++;
                    }
                }
            }
            total = matchCount;
            if (_offset >= total) {
                return (new uint256[](0), total);
            }
            uint256 size = total - _offset;
            if (size > _limit) size = _limit;
            ids = new uint256[](size);
            uint256 curIdx = 0;
            uint256 filled = 0;
            for (uint256 i = 0; i < _submittedRevals.length && filled < size; i++) {
                uint256 rId = _submittedRevals[i];
                RevaluationRequest storage req = _revaluations[rId];
                if (req.status == RevaluationStatus.Submitted) {
                    bytes32 sClass = studentClass[req.student];
                    if (examinerClasses[_examiner][sClass]) {
                        if (curIdx >= _offset) {
                            ids[filled] = rId;
                            filled++;
                        }
                        curIdx++;
                    }
                }
            }
        } else {
            uint256[] storage exRevals = _examinerRevals[_examiner];
            uint256 matchCount = 0;
            for (uint256 i = 0; i < exRevals.length; i++) {
                if (_revaluations[exRevals[i]].status == _status) {
                    matchCount++;
                }
            }
            total = matchCount;
            if (_offset >= total) {
                return (new uint256[](0), total);
            }
            uint256 size = total - _offset;
            if (size > _limit) size = _limit;
            ids = new uint256[](size);
            uint256 curIdx = 0;
            uint256 filled = 0;
            for (uint256 i = 0; i < exRevals.length && filled < size; i++) {
                if (_revaluations[exRevals[i]].status == _status) {
                    if (curIdx >= _offset) {
                        ids[filled] = exRevals[i];
                        filled++;
                    }
                    curIdx++;
                }
            }
        }
    }

    function getExaminerQueue(address _examiner, RevaluationStatus _status) external view returns (uint256[] memory) {
        (uint256[] memory ids, ) = getExaminerQueue(_examiner, _status, 0, 25);
        return ids;
    }

    function getFacultyQueue(
        address _faculty,
        RevaluationStatus _status,
        uint256 _offset,
        uint256 _limit
    ) public view returns (uint256[] memory ids, uint256 total) {
        if (_limit == 0 || _limit > 25) revert BatchTooLarge(_limit);
        uint256[] storage facRevals = _facultyRevals[_faculty];
        uint256 matchCount = 0;
        for (uint256 i = 0; i < facRevals.length; i++) {
            if (_revaluations[facRevals[i]].status == _status) {
                matchCount++;
            }
        }
        total = matchCount;
        if (_offset >= total) {
            return (new uint256[](0), total);
        }
        uint256 size = total - _offset;
        if (size > _limit) size = _limit;
        ids = new uint256[](size);
        uint256 curIdx = 0;
        uint256 filled = 0;
        for (uint256 i = 0; i < facRevals.length && filled < size; i++) {
            if (_revaluations[facRevals[i]].status == _status) {
                if (curIdx >= _offset) {
                    ids[filled] = facRevals[i];
                    filled++;
                }
                curIdx++;
            }
        }
    }

    function getFacultyQueue(address _faculty, RevaluationStatus _status) external view returns (uint256[] memory) {
        (uint256[] memory ids, ) = getFacultyQueue(_faculty, _status, 0, 25);
        return ids;
    }

    function getAllRevaluations(uint256 _offset, uint256 _limit) external view returns (RevaluationRequest[] memory reqs, uint256 total) {
        if (users[msg.sender].role != Role.Admin) revert Unauthorized();
        if (_limit == 0 || _limit > 25) revert BatchTooLarge(_limit);
        total = _revaluations.length;
        if (_offset >= total) {
            return (new RevaluationRequest[](0), total);
        }
        uint256 size = total - _offset;
        if (size > _limit) size = _limit;
        reqs = new RevaluationRequest[](size);
        for (uint256 i = 0; i < size; i++) {
            reqs[i] = _revaluations[_offset + i];
        }
    }

    // -----------------------------------------------------------------------
    //  Internals
    // -----------------------------------------------------------------------

    function _resultKey(string memory _rollNo, string memory _examId) internal pure returns (bytes32) {
        return keccak256(abi.encode(keccak256(abi.encodePacked(_rollNo)), keccak256(abi.encodePacked(_examId))));
    }

    function _computeResultHash(
        string memory _rollNo,
        string memory _examId,
        string[] memory _subjects,
        uint16[] memory _marks,
        uint16[] memory _maxMarks,
        uint8 _passPercent
    ) internal pure returns (bytes32) {
        return keccak256(abi.encode(_rollNo, _examId, _subjects, _marks, _maxMarks, _passPercent));
    }

    function _validateRegistration(address _wallet, string calldata _id, string calldata _name) internal view {
        if (_wallet == address(0)) revert ZeroAddress();
        if (_wallet == admin) revert AdminCannotBeRegistered();
        if (users[_wallet].wallet != address(0)) revert DuplicateWallet(_wallet);

        if (bytes(_id).length == 0) revert EmptyString("id");
        _validateStringLen(_id, "id", 32);
        if (bytes(_name).length == 0) revert EmptyString("name");
        _validateStringLen(_name, "name", 64);

        if (idToWallet[keccak256(abi.encodePacked(_id))] != address(0)) revert DuplicateId(_id);
    }

    function _createUser(address _wallet, string calldata _id, string calldata _name, Role _role) internal {
        users[_wallet] = User({
            wallet: _wallet,
            id: _id,
            name: _name,
            role: _role,
            active: true,
            registeredAt: uint64(block.timestamp)
        });
        idToWallet[keccak256(abi.encodePacked(_id))] = _wallet;
        emit UserRegistered(_wallet, _id, _name, _role, uint64(block.timestamp));
    }

    function _assignClass(address _faculty, string calldata _classCode) internal {
        bytes32 ch = _validateAndRegisterClass(_classCode);
        if (facultyClasses[_faculty][ch]) revert ClassAlreadyAssigned();
        facultyClasses[_faculty][ch] = true;
        _facultyClassList[_faculty].push(ch);
        emit ClassAssigned(_faculty, ch, _classCode, uint64(block.timestamp));
    }

    function _assignClassToExaminer(address _examiner, string calldata _classCode) internal {
        bytes32 ch = _validateAndRegisterClass(_classCode);
        if (examinerClasses[_examiner][ch]) revert ClassAlreadyAssigned();
        examinerClasses[_examiner][ch] = true;
        _examinerClassList[_examiner].push(ch);
        emit ClassAssigned(_examiner, ch, _classCode, uint64(block.timestamp));
    }

    function _validateAndRegisterClass(string calldata _classCode) internal returns (bytes32) {
        if (bytes(_classCode).length == 0) revert EmptyString("classCode");
        _validateStringLen(_classCode, "classCode", 16);
        bytes memory b = bytes(_classCode);
        for (uint256 i = 0; i < b.length; i++) {
            bytes1 c = b[i];
            bool ok = (c >= 0x41 && c <= 0x5A) || (c >= 0x30 && c <= 0x39) || c == 0x2D;
            if (!ok) revert InvalidClassFormat(_classCode);
        }
        bytes32 ch = keccak256(abi.encodePacked(_classCode));
        if (!_classExists[ch]) {
            _classExists[ch] = true;
            classList.push(ch);
            classLabels[ch] = _classCode;
        }
        return ch;
    }

    function _validateResultArrays(
        string[] calldata _subjects,
        uint16[] calldata _marks,
        uint16[] calldata _maxMarks
    ) internal pure {
        if (_subjects.length == 0) revert EmptyArray();
        if (_subjects.length > 12) revert TooManySubjects();
        if (_subjects.length != _marks.length || _subjects.length != _maxMarks.length) revert ArrayLengthMismatch();
        for (uint256 i = 0; i < _marks.length; i++) {
            if (_maxMarks[i] == 0 || _maxMarks[i] > 1000) revert InvalidMaxMarks(i, _maxMarks[i]);
            if (_marks[i] > _maxMarks[i]) revert MarksExceedMax(i, _marks[i], _maxMarks[i]);
        }
    }

    function _requireStudentInFacultyClass(string calldata _rollNo) internal view returns (address) {
        address sw = idToWallet[keccak256(abi.encodePacked(_rollNo))];
        if (sw == address(0)) revert UserNotFound();
        User storage s = users[sw];
        if (s.role != Role.Student) revert UserNotFound();
        if (!s.active) revert UserInactive();
        bytes32 sClass = studentClass[sw];
        if (!facultyClasses[msg.sender][sClass]) revert ClassNotAssigned(msg.sender, classLabels[sClass]);
        return sw;
    }

    function _setVersion(
        bytes32 _rKey,
        uint32 _ver,
        string[] memory _subjects,
        uint16[] memory _marks,
        uint16[] memory _maxMarks,
        bytes32 _hash,
        address _by,
        string memory _reason,
        uint8 _passPercent
    ) internal {
        ResultVersion storage rv = _versions[_rKey][_ver];
        rv.subjects = _subjects;
        rv.marks = _marks;
        rv.maxMarks = _maxMarks;
        rv.resultHash = _hash;
        rv.version = _ver;
        rv.enteredBy = _by;
        rv.timestamp = uint64(block.timestamp);
        rv.reason = _reason;
        rv.passPercent = _passPercent;
    }

    function _validateStringLen(string calldata _str, string memory _field, uint256 _max) internal pure {
        if (bytes(_str).length > _max) revert InvalidStringLength(_field, bytes(_str).length);
    }

    function _strEq(string calldata a, string calldata b) internal pure returns (bool) {
        return keccak256(abi.encodePacked(a)) == keccak256(abi.encodePacked(b));
    }

    function _uintToString(uint256 value) internal pure returns (string memory) {
        if (value == 0) return "0";
        uint256 temp = value;
        uint256 digits;
        while (temp != 0) {
            digits++;
            temp /= 10;
        }
        bytes memory buffer = new bytes(digits);
        while (value != 0) {
            digits -= 1;
            buffer[digits] = bytes1(uint8(48 + uint256(value % 10)));
            value /= 10;
        }
        return string(buffer);
    }
}
