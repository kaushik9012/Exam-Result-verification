// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title ExamResultRegistry
/// @notice Tamper-proof on-chain examination result management with role-based access,
///         versioned results, correction workflows, and a transparent audit trail.
/// @dev All marks data is stored on-chain. Events emit only hashes (never marks)
///      to preserve privacy on the public log.

contract ExamResultRegistry {

    // -----------------------------------------------------------------------
    //  Enums
    // -----------------------------------------------------------------------

    enum Role             { None, Admin, Faculty, Student }
    enum Status           { Draft, Published }
    enum CorrectionStatus { Pending, Approved, Rejected }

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

    mapping(bytes32 => Result)                              private _results;
    mapping(bytes32 => mapping(uint32 => ResultVersion))    private _versions;

    CorrectionRequest[] private _corrections;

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
    error ClassNotAssigned(address faculty, string classCode);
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

    // -----------------------------------------------------------------------
    //  Events
    // -----------------------------------------------------------------------

    event UserRegistered(address indexed wallet, string id, string name, Role role, uint64 timestamp);
    event UserStatusChanged(address indexed wallet, bool active, uint64 timestamp);
    event ClassAssigned(address indexed faculty, bytes32 indexed classHash, string classCode, uint64 timestamp);
    event ClassRemoved(address indexed faculty, bytes32 indexed classHash, string classCode, uint64 timestamp);
    event ResultDrafted(bytes32 indexed resultKey, string rollNo, string examId, uint32 version, bytes32 resultHash, address indexed by, uint64 timestamp);
    event ResultPublished(bytes32 indexed resultKey, string rollNo, string examId, uint32 version, bytes32 resultHash, address indexed by, uint64 timestamp);
    event CorrectionRequested(uint256 indexed requestId, bytes32 indexed resultKey, string rollNo, string examId, address indexed by, string reason, uint64 timestamp);
    event CorrectionApproved(uint256 indexed requestId, bytes32 indexed resultKey, uint32 newVersion, bytes32 newResultHash, uint64 timestamp);
    event CorrectionRejected(uint256 indexed requestId, bytes32 indexed resultKey, string adminNote, uint64 timestamp);
    event AdminTransferProposed(address indexed current, address indexed proposed, uint64 timestamp);
    event AdminTransferred(address indexed previous, address indexed newAdmin, uint64 timestamp);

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
    //  Constructor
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

        bytes32 rHash = _computeResultHash(_rollNo, _examId, _subjects, _marks, _maxMarks);
        uint32 ver = 1;

        r.resultKey = rKey;
        r.status = Status.Draft;
        r.currentVersion = ver;
        r.rollNo = _rollNo;
        r.examId = _examId;

        _setVersion(rKey, ver, _subjects, _marks, _maxMarks, rHash, msg.sender, "");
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
    //  Admin -- Corrections
    // -----------------------------------------------------------------------

    function approveCorrection(uint256 _requestId) external onlyAdmin {
        if (_requestId >= _corrections.length) revert CorrectionNotFound();
        CorrectionRequest storage cr = _corrections[_requestId];
        if (cr.status != CorrectionStatus.Pending) revert CorrectionAlreadyProcessed();

        cr.status = CorrectionStatus.Approved;
        cr.resolvedAt = uint64(block.timestamp);

        Result storage r = _results[cr.resultKey];
        uint32 newVer = r.currentVersion + 1;
        r.currentVersion = newVer;

        bytes32 newHash = _computeResultHash(cr.rollNo, cr.examId, cr.newSubjects, cr.newMarks, cr.newMaxMarks);
        _setVersion(cr.resultKey, newVer, cr.newSubjects, cr.newMarks, cr.newMaxMarks, newHash, cr.requestedBy, cr.reason);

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
        } else if (users[msg.sender].role != Role.Admin) {
            revert Unauthorized();
        }

        return _versions[rKey][_version];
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
    //  Internals
    // -----------------------------------------------------------------------

    function _resultKey(string calldata _rollNo, string calldata _examId) internal pure returns (bytes32) {
        return keccak256(abi.encode(keccak256(abi.encodePacked(_rollNo)), keccak256(abi.encodePacked(_examId))));
    }

    function _computeResultHash(
        string memory _rollNo,
        string memory _examId,
        string[] memory _subjects,
        uint16[] memory _marks,
        uint16[] memory _maxMarks
    ) internal pure returns (bytes32) {
        return keccak256(abi.encode(_rollNo, _examId, _subjects, _marks, _maxMarks));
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
        string memory _reason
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
    }

    function _validateStringLen(string calldata _str, string memory _field, uint256 _max) internal pure {
        if (bytes(_str).length > _max) revert InvalidStringLength(_field, bytes(_str).length);
    }

    function _strEq(string calldata a, string calldata b) internal pure returns (bool) {
        return keccak256(abi.encodePacked(a)) == keccak256(abi.encodePacked(b));
    }
}
